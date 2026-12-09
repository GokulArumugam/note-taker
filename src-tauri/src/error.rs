use std::fmt;

pub type AppResult<T> = std::result::Result<T, String>;

#[derive(Debug)]
pub enum VaultError {
    NotFound(String),
    InvalidPath(&'static str),
    InvalidName(&'static str),
    TooLarge(&'static str),
    AlreadyExists(&'static str),
    Io(std::io::Error),
    Other(String),
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound(m) => write!(f, "{m}"),
            Self::InvalidPath(m) => write!(f, "{m}"),
            Self::InvalidName(m) => write!(f, "{m}"),
            Self::TooLarge(m) => write!(f, "{m}"),
            Self::AlreadyExists(m) => write!(f, "{m}"),
            Self::Io(e) => write!(f, "{e}"),
            Self::Other(m) => write!(f, "{m}"),
        }
    }
}

impl From<std::io::Error> for VaultError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<VaultError> for String {
    fn from(e: VaultError) -> Self {
        e.to_string()
    }
}
