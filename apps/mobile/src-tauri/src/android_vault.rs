//! The Android application class loader resolves the vault even on Tokio worker threads.
use crate::store::SecretVault;
use jni::objects::{JClass, JObject, JString, JValue};
use jni::JavaVM;
use zeroize::Zeroizing;

pub struct AndroidVault;

impl AndroidVault {
    fn access(&self, op: &str, id: &str, token: &str) -> Result<Option<Zeroizing<String>>, String> {
        invoke_android("HostVault", op, id, token)
    }
}

pub fn install_apk(path: &str, version: &str) -> Result<(), String> {
    match invoke_android("UpdateInstaller", "install", path, version)?
        .as_deref()
        .map(String::as_str)
    {
        Some("permission") => Err("permission".into()),
        Some("started") => Ok(()),
        _ => Err("installer".into()),
    }
}

fn invoke_android(
    class_name: &str,
    op: &str,
    id: &str,
    token: &str,
) -> Result<Option<Zeroizing<String>>, String> {
    let context = ndk_context::android_context();
    // Tao installs the process JVM and retains the application global reference for its lifetime.
    let vm =
        unsafe { JavaVM::from_raw(context.vm().cast()) }.map_err(|_| "Android JVM unavailable")?;
    let application = unsafe { JObject::from_raw(context.context().cast()) };
    let mut env = vm
        .attach_current_thread()
        .map_err(|_| "Android vault thread unavailable")?;
    let result = env.with_local_frame(12, |env| -> jni::errors::Result<_> {
            let loader = env.call_method(&application, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
            let name = env.new_string(format!("ai.truenorth.mobile.{class_name}"))?;
            let class = JClass::from(env.call_method(loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?);
            let op = env.new_string(op)?;
            let id = env.new_string(id)?;
            let token = env.new_string(token)?;
            let value = env.call_static_method(class, "access",
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(&application), JValue::Object(&op), JValue::Object(&id), JValue::Object(&token)])?.l()?;
            if value.is_null() { return Ok(None); }
            let text: String = env.get_string(&JString::from(value))?.into();
            Ok(Some(Zeroizing::new(text)))
        });
    result.map_err(|_| {
        // A Java exception must not escape into the next call on this thread.
        let _ = env.exception_clear();
        "Android Keystore unavailable. Unlock the device or pair again.".to_string()
    })
}

impl SecretVault for AndroidVault {
    fn get_bearer(&self, id: &str) -> Result<Option<Zeroizing<String>>, String> {
        self.access("get", id, "")
    }
    fn set_bearer(&self, id: &str, token: &str) -> Result<(), String> {
        self.access("set", id, token).map(|_| ())
    }
    fn delete_bearer(&self, id: &str) -> Result<(), String> {
        self.access("delete", id, "").map(|_| ())
    }
}
