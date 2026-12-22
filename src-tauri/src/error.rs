/// Errors cross the IPC boundary as text the interface can show directly.
pub type AppResult<T> = std::result::Result<T, String>;
