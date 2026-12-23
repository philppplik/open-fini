//! WebAssembly for the bundled libraries (manifold, meshoptimizer), on the wasmi interpreter. The JavaScript half is
//! js/wasm.mjs. One store holds everything; functions, memories, tables and globals are numbered.
//!
//! WebAssembly calls JavaScript and JavaScript calls back into WebAssembly while the first call is still running, so
//! the store is reached through the innermost running host call (`CALLERS`) when there is one.

use std::cell::{Cell, RefCell};

use rquickjs::{qjs, Array, BigInt, Ctx, Exception, Function, Object, Persistent, Result, Value};
use wasmi::{
    AsContextMut, Caller, Engine, Extern, Func, FuncType, Global, Instance, Linker, Memory, Module,
    Nullable, Ref, Store, StoreContextMut, Table, Val, ValType,
};

struct Mem {
    memory: Memory,
    /// The ArrayBuffer handed out last, with the address and size it shows.
    view: Option<(usize, usize, Persistent<Value<'static>>)>,
}

struct State {
    engine: Engine,
    modules: Vec<Module>,
    funcs: Vec<Func>,
    tables: Vec<Table>,
    globals: Vec<Global>,
}

thread_local! {
    static STORE: RefCell<Option<Box<Store<()>>>> = const { RefCell::new(None) };
    static CALLERS: RefCell<Vec<*mut Caller<'static, ()>>> = const { RefCell::new(Vec::new()) };
    static STATE: RefCell<State> = RefCell::new(State {
        engine: Engine::default(), modules: Vec::new(), funcs: Vec::new(), tables: Vec::new(), globals: Vec::new(),
    });
    static MEMS: RefCell<Vec<Mem>> = const { RefCell::new(Vec::new()) };
    /// The context of the running call, for host functions (one context exists, on this thread only).
    static CTX: Cell<*mut qjs::JSContext> = const { Cell::new(std::ptr::null_mut()) };
    /// An exception a JavaScript import threw, on its way through WebAssembly.
    static THROWN: RefCell<Option<Persistent<Value<'static>>>> = const { RefCell::new(None) };
}

/// Runs `f` with the store: the running host call's view of it, or the store itself.
fn with_store<R>(f: impl FnOnce(StoreContextMut<'_, ()>) -> R) -> R {
    let top = CALLERS.with(|c| c.borrow().last().copied());
    let store: *mut Store<()> = match top {
        // SAFETY: the caller lives on the stack of a host function below us on this thread (see `host`), which does
        // not touch it until the JavaScript it called returns.
        Some(caller) => return f(unsafe { (*caller).as_context_mut() }),
        None => STORE.with(|s| {
            let engine = STATE.with(|s| s.borrow().engine.clone());
            &mut **s
                .borrow_mut()
                .get_or_insert_with(|| Box::new(Store::new(&engine, ()))) as *mut _
        }),
    };
    // SAFETY: the box is never replaced, and no other reference exists: without a running host call nothing else is
    // using the store on this thread.
    f(unsafe { (*store).as_context_mut() })
}

fn add_func(f: Func) -> i32 {
    STATE.with(|s| {
        let funcs = &mut s.borrow_mut().funcs;
        funcs.push(f);
        funcs.len() as i32 - 1
    })
}

fn to_js<'js>(ctx: &Ctx<'js>, v: &Val) -> Result<Value<'js>> {
    Ok(match v {
        Val::I32(x) => Value::new_int(ctx.clone(), *x),
        Val::I64(x) => BigInt::from_i64(ctx.clone(), *x)?.into_value(),
        Val::F32(x) => Value::new_number(ctx.clone(), f32::from(*x) as f64),
        Val::F64(x) => Value::new_number(ctx.clone(), f64::from(*x)),
        _ => Value::new_undefined(ctx.clone()),
    })
}

/// JavaScript's ToInt32.
fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32
}

fn from_js<'js>(v: Option<Value<'js>>, ty: &ValType) -> Result<Val> {
    let num = |v: &Option<Value<'js>>| -> f64 {
        v.as_ref()
            .and_then(|v| {
                v.as_number()
                    .or_else(|| v.as_bool().map(|b| b as i32 as f64))
            })
            .unwrap_or(f64::NAN)
    };
    Ok(match ty {
        ValType::I32 => Val::I32(to_int32(num(&v))),
        ValType::I64 => Val::I64(match v.and_then(|v| v.into_big_int()) {
            Some(b) => b.to_i64()?,
            None => 0,
        }),
        ValType::F32 => Val::F32((num(&v) as f32).into()),
        ValType::F64 => Val::F64(num(&v).into()),
        other => Val::default_for_ty(*other),
    })
}

/// Detaches the ArrayBuffers of memories that moved or grew, as the WebAssembly API asks for. Must run before
/// JavaScript continues, because the old address is no longer valid.
fn sync_memories(ctx: &Ctx<'_>) {
    MEMS.with(|m| {
        for mem in m.borrow_mut().iter_mut() {
            let Some((ptr, len, _)) = mem.view else {
                continue;
            };
            let now = with_store(|s| (mem.memory.data_ptr(&s) as usize, mem.memory.data_size(&s)));
            if now != (ptr, len) {
                if let Some((_, _, old)) = mem.view.take() {
                    if let Ok(v) = old.restore(ctx) {
                        // SAFETY: `v` is a live ArrayBuffer of this context.
                        unsafe { qjs::JS_DetachArrayBuffer(ctx.as_raw().as_ptr(), v.as_raw()) };
                    }
                }
            }
        }
    });
}

/// The body of an import: calls the JavaScript function.
fn host(
    f: &'static Persistent<Function<'static>>,
    results: &[ValType],
    mut caller: Caller<'_, ()>,
    args: &[Val],
    out: &mut [Val],
) -> std::result::Result<(), wasmi::Error> {
    // SAFETY: host functions only run inside `call` or `instance` on the JavaScript thread, which set CTX.
    let ctx = unsafe { Ctx::from_raw(std::ptr::NonNull::new_unchecked(CTX.with(|c| c.get()))) };
    let ptr = (&mut caller as *mut Caller<'_, ()>).cast::<Caller<'static, ()>>();
    CALLERS.with(|c| c.borrow_mut().push(ptr));
    sync_memories(&ctx);
    let run = || -> Result<Vec<Val>> {
        let func = f.clone().restore(&ctx)?;
        let mut a = rquickjs::function::Args::new(ctx.clone(), args.len());
        for v in args {
            a.push_arg(to_js(&ctx, v)?)?;
        }
        let r: Value = func.call_arg(a)?;
        results
            .iter()
            .enumerate()
            .map(|(i, ty)| from_js((i == 0).then(|| r.clone()), ty))
            .collect()
    };
    let r = run();
    CALLERS.with(|c| c.borrow_mut().pop());
    match r {
        Ok(v) => {
            out.clone_from_slice(&v);
            Ok(())
        }
        Err(_) => {
            let e = Persistent::save(&ctx, ctx.catch());
            THROWN.with(|t| *t.borrow_mut() = Some(e));
            Err(wasmi::Error::new("a JavaScript import threw"))
        }
    }
}

/// Turns a failed call into the JavaScript exception it came from, or a trap.
fn failed<'js>(ctx: &Ctx<'js>, e: wasmi::Error) -> Result<Value<'js>> {
    if let Some(t) = THROWN.with(|t| t.borrow_mut().take()) {
        let v = t.restore(ctx)?;
        return Err(ctx.throw(v));
    }
    let o = Object::new(ctx.clone())?;
    o.set("trap", e.to_string())?;
    Ok(o.into_value())
}

fn call<'js>(ctx: Ctx<'js>, id: usize, args: Array<'js>) -> Result<Value<'js>> {
    let f = STATE.with(|s| s.borrow().funcs[id]);
    CTX.with(|c| c.set(ctx.as_raw().as_ptr()));
    let ty = with_store(|s| f.ty(&s));
    let mut input = Vec::with_capacity(ty.params().len());
    for (i, t) in ty.params().iter().enumerate() {
        input.push(from_js(args.get(i).ok(), t)?);
    }
    let mut output: Vec<Val> = ty
        .results()
        .iter()
        .map(|t| Val::default_for_ty(*t))
        .collect();
    let r = with_store(|s| f.call(s, &input, &mut output));
    sync_memories(&ctx);
    match r {
        Err(e) => failed(&ctx, e),
        Ok(()) => match output.first() {
            Some(v) => to_js(&ctx, v),
            None => Ok(Value::new_undefined(ctx.clone())),
        },
    }
}

fn module(ctx: Ctx<'_>, bytes: Value<'_>) -> Result<usize> {
    let engine = STATE.with(|s| s.borrow().engine.clone());
    let data = crate::host::bytes_of(&ctx, &bytes)?;
    let m =
        Module::new(&engine, data).map_err(|e| Exception::throw_message(&ctx, &e.to_string()))?;
    Ok(STATE.with(|s| {
        let list = &mut s.borrow_mut().modules;
        list.push(m);
        list.len() - 1
    }))
}

fn imports(id: usize) -> Vec<Vec<String>> {
    STATE.with(|s| {
        s.borrow().modules[id]
            .imports()
            .map(|i| vec![i.module().to_string(), i.name().to_string()])
            .collect()
    })
}

fn instance<'js>(ctx: Ctx<'js>, id: usize, given: Array<'js>) -> Result<Array<'js>> {
    CTX.with(|c| c.set(ctx.as_raw().as_ptr()));
    let (engine, module) = STATE.with(|s| {
        let s = s.borrow();
        (s.engine.clone(), s.modules[id].clone())
    });
    let fail = |e: String| Exception::throw_message(&ctx, &e);
    let mut linker = Linker::<()>::new(&engine);
    for (i, import) in module.imports().enumerate() {
        let Some(ty) = import.ty().func() else {
            return Err(fail(format!(
                "{}.{}: only functions can be imported",
                import.module(),
                import.name()
            )));
        };
        let v: Value = given.get(i)?;
        let func = if let Some(n) = v.as_number() {
            STATE.with(|s| s.borrow().funcs[n as usize])
        } else {
            let f = v
                .into_function()
                .ok_or_else(|| fail("an import is not a function".into()))?;
            // imports live as long as the program: a handful per library
            let saved: &'static Persistent<Function<'static>> =
                Box::leak(Box::new(Persistent::save(&ctx, f)));
            let saved = JsThread(saved);
            let results: Vec<ValType> = ty.results().to_vec();
            let ty: FuncType = ty.clone();
            with_store(|s| {
                Func::new(s, ty, move |caller, args, out| {
                    let f = &saved;
                    host(f.0, &results, caller, args, out)
                })
            })
        };
        linker
            .define(import.module(), import.name(), func)
            .map_err(|e| fail(e.to_string()))?;
    }
    let made: std::result::Result<Instance, wasmi::Error> =
        with_store(|s| linker.instantiate_and_start(s, &module));
    let made = match made {
        Ok(i) => i,
        Err(e) => {
            let v = failed(&ctx, e)?;
            let trap: String = v.get::<Object>()?.get("trap")?;
            return Err(fail(trap));
        }
    };
    let exports: Vec<(String, Extern)> = with_store(|s| {
        made.exports(&s)
            .map(|e| (e.name().to_string(), e.into_extern()))
            .collect()
    });
    let out = Array::new(ctx.clone())?;
    for (i, (name, e)) in exports.into_iter().enumerate() {
        let (kind, id) = match e {
            Extern::Func(f) => ("func", add_func(f) as usize),
            Extern::Memory(memory) => (
                "memory",
                MEMS.with(|m| {
                    let mut m = m.borrow_mut();
                    m.push(Mem { memory, view: None });
                    m.len() - 1
                }),
            ),
            Extern::Table(t) => (
                "table",
                STATE.with(|s| {
                    let l = &mut s.borrow_mut().tables;
                    l.push(t);
                    l.len() - 1
                }),
            ),
            Extern::Global(g) => (
                "global",
                STATE.with(|s| {
                    let l = &mut s.borrow_mut().globals;
                    l.push(g);
                    l.len() - 1
                }),
            ),
        };
        let row = Array::new(ctx.clone())?;
        row.set(0, name)?;
        row.set(1, kind)?;
        row.set(2, id)?;
        out.set(i, row)?;
    }
    Ok(out)
}

/// A value that stays on the JavaScript thread although wasmi asks host functions to be `Send + Sync`: the store and
/// every call into it live on that one thread.
struct JsThread<T>(T);
unsafe impl<T> Send for JsThread<T> {}
unsafe impl<T> Sync for JsThread<T> {}

fn memory(ctx: Ctx<'_>, id: usize) -> Result<Value<'_>> {
    sync_memories(&ctx);
    MEMS.with(|m| {
        let mem = &mut m.borrow_mut()[id];
        if let Some((_, _, v)) = &mem.view {
            return v.clone().restore(&ctx);
        }
        let (ptr, len) = with_store(|s| (mem.memory.data_ptr(&s), mem.memory.data_size(&s)));
        // SAFETY: the buffer shows the memory without owning it (no free function). `sync_memories` detaches it before
        // JavaScript can see it after the memory moved, and the store lives until the program ends.
        let v = unsafe {
            let raw = qjs::JS_NewArrayBuffer(
                ctx.as_raw().as_ptr(),
                ptr,
                len as _,
                0,
                None,
                std::ptr::null_mut(),
                false,
            );
            Value::from_raw(ctx.clone(), raw)
        };
        mem.view = Some((ptr as usize, len, Persistent::save(&ctx, v.clone())));
        Ok(v)
    })
}

fn memory_grow(ctx: Ctx<'_>, id: usize, pages: u32) -> Result<f64> {
    let memory = MEMS.with(|m| m.borrow()[id].memory);
    let r = with_store(|s| memory.grow(s, pages as u64));
    sync_memories(&ctx);
    r.map(|n| n as f64)
        .map_err(|_| Exception::throw_range(&ctx, "WebAssembly.Memory.grow(): out of memory"))
}

fn table(id: usize) -> Table {
    STATE.with(|s| s.borrow().tables[id])
}

fn func_ref(id: i32) -> Ref {
    Ref::Func(if id < 0 {
        Nullable::Null
    } else {
        Nullable::Val(STATE.with(|s| s.borrow().funcs[id as usize]))
    })
}

fn table_get(ctx: Ctx<'_>, id: usize, i: u32) -> Result<i32> {
    match with_store(|s| table(id).get(&s, i as u64)) {
        Some(Ref::Func(Nullable::Val(f))) => Ok(add_func(f)),
        Some(_) => Ok(-1),
        None => Err(Exception::throw_range(&ctx, "table index out of range")),
    }
}

fn table_set(ctx: Ctx<'_>, id: usize, i: u32, f: i32) -> Result<()> {
    with_store(|s| table(id).set(s, i as u64, func_ref(f)))
        .map_err(|e| Exception::throw_range(&ctx, &e.to_string()))
}

fn table_grow(ctx: Ctx<'_>, id: usize, n: u32) -> Result<f64> {
    with_store(|s| table(id).grow(s, n as u64, func_ref(-1)))
        .map(|n| n as f64)
        .map_err(|e| Exception::throw_range(&ctx, &e.to_string()))
}

fn global(ctx: Ctx<'_>, id: usize) -> Result<Value<'_>> {
    let g = STATE.with(|s| s.borrow().globals[id]);
    let v = with_store(|s| g.get(&s));
    to_js(&ctx, &v)
}

pub fn install<'js>(ctx: &Ctx<'js>, n: &Object<'js>) -> Result<()> {
    n.set("wasmModule", Function::new(ctx.clone(), module)?)?;
    n.set("wasmImports", Function::new(ctx.clone(), imports)?)?;
    n.set("wasmInstance", Function::new(ctx.clone(), instance)?)?;
    n.set("wasmCall", Function::new(ctx.clone(), call)?)?;
    n.set("wasmMemory", Function::new(ctx.clone(), memory)?)?;
    n.set("wasmMemoryGrow", Function::new(ctx.clone(), memory_grow)?)?;
    n.set("wasmTableGet", Function::new(ctx.clone(), table_get)?)?;
    n.set("wasmTableSet", Function::new(ctx.clone(), table_set)?)?;
    n.set("wasmTableGrow", Function::new(ctx.clone(), table_grow)?)?;
    n.set(
        "wasmTableSize",
        Function::new(ctx.clone(), |id: usize| {
            with_store(|s| table(id).size(&s)) as f64
        })?,
    )?;
    n.set("wasmGlobal", Function::new(ctx.clone(), global)?)?;
    Ok(())
}
