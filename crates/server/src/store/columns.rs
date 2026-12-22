//! Types kept as rows: `columns!` says a type's columns once, for reading and for writing them.

use rusqlite::types::{FromSql, Null, Type, ValueRef};
use rusqlite::{Connection, Row, ToSql};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// Takes the value of the next column.
pub type Bind<'a> = dyn FnMut(&dyn ToSql) -> rusqlite::Result<()> + 'a;

/// A type with columns of its own in a table, read and written in the order of their names.
pub trait Columns: Sized {
    fn names() -> Vec<&'static str>;
    /// Reads one from column `i` on, and moves `i` past it.
    fn read(r: &Row, i: &mut usize) -> rusqlite::Result<Self>;
    /// Gives `to` its value in each.
    fn bind(&self, to: &mut Bind) -> rusqlite::Result<()>;
}

/// None is `NULL` in every column.
impl<T: Columns> Columns for Option<T> {
    fn names() -> Vec<&'static str> {
        T::names()
    }

    fn read(r: &Row, i: &mut usize) -> rusqlite::Result<Self> {
        if r.get_ref(*i)? == ValueRef::Null {
            *i += T::names().len();
            return Ok(None);
        }
        T::read(r, i).map(Some)
    }

    fn bind(&self, to: &mut Bind) -> rusqlite::Result<()> {
        match self {
            Some(t) => t.bind(to),
            None => T::names().iter().try_for_each(|_| to(&Null)),
        }
    }
}

/// The columns of a struct, one to a field, of the field's name or the one after `as`: as it is, `json` for one
/// kept as JSON, `(Type)` for one with several columns, or `elsewhere` for one in none, which reading leaves empty.
macro_rules! columns {
    ($type:ident { $($field:ident $(as $name:literal)? $(: $how:tt)?),+ $(,)? }) => {
        impl $crate::store::columns::Columns for $type {
            fn names() -> Vec<&'static str> {
                let mut names = Vec::new();
                $(columns!(@names names, $field $(as $name)? $(: $how)?);)+
                names
            }

            fn read(r: &rusqlite::Row, i: &mut usize) -> rusqlite::Result<Self> {
                Ok(Self { $($field: columns!(@read r, i $(, $how)?)),+ })
            }

            fn bind(&self, to: &mut $crate::store::columns::Bind) -> rusqlite::Result<()> {
                $(columns!(@bind to, &self.$field $(, $how)?);)+
                Ok(())
            }
        }
    };
    (@names $names:ident, $field:ident: elsewhere) => {};
    (@names $names:ident, $field:ident: ($type:ty)) => { $names.extend(<$type as $crate::store::columns::Columns>::names()) };
    (@names $names:ident, $field:ident as $name:literal $(: $how:tt)?) => { $names.push($name) };
    (@names $names:ident, $field:ident $(: $how:tt)?) => { $names.push(stringify!($field)) };
    (@read $r:ident, $i:ident) => { $crate::store::columns::one($r, $i)? };
    (@read $r:ident, $i:ident, json) => { $crate::store::columns::json($r, $i)? };
    (@read $r:ident, $i:ident, elsewhere) => { Default::default() };
    (@read $r:ident, $i:ident, ($type:ty)) => { <$type as $crate::store::columns::Columns>::read($r, $i)? };
    (@bind $to:ident, $field:expr) => { $to($field)? };
    (@bind $to:ident, $field:expr, json) => { $to(&$crate::store::columns::Json::column($field))? };
    (@bind $to:ident, $field:expr, elsewhere) => {};
    (@bind $to:ident, $field:expr, ($type:ty)) => { <$type as $crate::store::columns::Columns>::bind($field, $to)? };
}
pub(super) use columns;

pub(super) fn one<T: FromSql>(r: &Row, i: &mut usize) -> rusqlite::Result<T> {
    let v = r.get(*i)?;
    *i += 1;
    Ok(v)
}

pub(super) fn json<T: Json>(r: &Row, i: &mut usize) -> rusqlite::Result<T> {
    let at = *i;
    T::of(one(r, i)?).map_err(|e| invalid(at, e))
}

/// What a column has as JSON: `NULL` for none of it.
pub(super) trait Json: Sized {
    fn column(&self) -> Option<String>;
    fn of(column: Option<String>) -> serde_json::Result<Self>;
}

impl<T: Serialize + DeserializeOwned> Json for Option<T> {
    fn column(&self) -> Option<String> {
        self.as_ref().map(json_text)
    }

    fn of(column: Option<String>) -> serde_json::Result<Self> {
        column.map(|s| serde_json::from_str(&s)).transpose()
    }
}

impl<T: Serialize + DeserializeOwned> Json for Vec<T> {
    fn column(&self) -> Option<String> {
        (!self.is_empty()).then(|| json_text(self))
    }

    fn of(column: Option<String>) -> serde_json::Result<Self> {
        column.map_or(Ok(Vec::new()), |s| serde_json::from_str(&s))
    }
}

/// What is in column `i` is none the type may have.
pub(super) fn invalid(i: usize, e: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(i, Type::Text, e.into())
}

pub(super) fn json_text(v: &impl Serialize) -> String {
    serde_json::to_string(v).expect("plain data")
}

/// `v` as what is kept as those bits, by the type the other columns say it is.
pub(super) fn of_bits<T: FromSql>(bits: Option<u32>) -> rusqlite::Result<T> {
    T::column_result(bits.map_or(ValueRef::Null, |b| ValueRef::Integer(b.into()))).map_err(|e| invalid(0, e))
}

/// The columns of `T`, to select.
pub(super) fn names<T: Columns>() -> String {
    T::names().join(", ")
}

/// Reads a `T` whose columns are the row's first.
pub(super) fn row<T: Columns>(r: &Row) -> rusqlite::Result<T> {
    T::read(r, &mut 0)
}

/// Adds `t` to `table`, as `owner`'s.
pub(super) fn insert(c: &Connection, table: &str, owner: &str, t: &impl Columns) -> rusqlite::Result<()> {
    write(c, table, owner, t, "")
}

/// Puts `t` in `table`, as `owner`'s, in place of the row with the same `key`.
pub(super) fn put<T: Columns>(c: &Connection, table: &str, key: &str, owner: &str, t: &T) -> rusqlite::Result<()> {
    let kept: Vec<&str> = key.split(", ").collect();
    let set: Vec<String> = T::names().iter().filter(|n| !kept.contains(n)).map(|n| format!("{n} = excluded.{n}")).collect();
    write(c, table, owner, t, &format!(" ON CONFLICT ({key}) DO UPDATE SET {}", set.join(", ")))
}

fn write<T: Columns>(c: &Connection, table: &str, owner: &str, t: &T, conflict: &str) -> rusqlite::Result<()> {
    let places = "?, ".repeat(T::names().len());
    run(c, &format!("INSERT INTO {table} ({}, owner_id) VALUES ({places}?){conflict}", names::<T>()), t, &[&owner])
}

/// Puts `t`, its `id` its first column, in place of the row of `table` with that; `owner`'s from then on, if given.
pub(super) fn update<T: Columns>(c: &Connection, table: &str, owner: Option<&str>, t: &T) -> rusqlite::Result<()> {
    let mut set: Vec<String> = T::names().iter().enumerate().skip(1).map(|(i, n)| format!("{n} = ?{}", i + 1)).collect();
    if owner.is_some() {
        set.push(format!("owner_id = ?{}", T::names().len() + 1));
    }
    let owner = owner.iter().map(|o| o as &dyn ToSql).collect::<Vec<_>>();
    run(c, &format!("UPDATE {table} SET {} WHERE id = ?1", set.join(", ")), t, &owner)
}

/// Runs `sql` with the values of `t`, then `more`.
fn run(c: &Connection, sql: &str, t: &impl Columns, more: &[&dyn ToSql]) -> rusqlite::Result<()> {
    let mut statement = c.prepare_cached(sql)?;
    let mut place = 0;
    let mut to = |v: &dyn ToSql| {
        place += 1;
        statement.raw_bind_parameter(place, v)
    };
    t.bind(&mut to)?;
    more.iter().try_for_each(|v| to(v))?;
    statement.raw_execute()?;
    Ok(())
}
