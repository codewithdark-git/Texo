//! Numbers exactly as they stand in a data file: a decimal (digits and a
//! scale) instead of a float, so sums, means and differences are exact and
//! nothing is rounded on the way into the paper.

/// `m` × 10^-`s`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Dec {
    pub m: i128,
    pub s: u32,
}

/// Larger scales (1e-40) aren't results anyone types into a table.
const MAX_SCALE: u32 = 30;

fn pow10(n: u32) -> Option<i128> {
    10i128.checked_pow(n)
}

impl Dec {
    /// Reads `12`, `-3.50`, `+.5`, `1.2e-3` (a point as the decimal mark).
    pub fn parse(s: &str) -> Option<Dec> {
        let s = s.trim().replace(['\u{2212}', '\u{2013}'], "-");
        let (neg, body) = match s.strip_prefix('-') {
            Some(r) => (true, r),
            None => (false, s.strip_prefix('+').unwrap_or(&s)),
        };
        let (mant, exp) = match body.find(['e', 'E']) {
            Some(i) => (&body[..i], body[i + 1..].parse::<i32>().ok()?),
            None => (body, 0),
        };
        let (int, frac) = mant.split_once('.').unwrap_or((mant, ""));
        if int.is_empty() && frac.is_empty() || !int.chars().chain(frac.chars()).all(|c| c.is_ascii_digit()) {
            return None;
        }
        let digits = format!("{int}{frac}");
        let mut m: i128 = digits.trim_start_matches('0').parse().or_else(|e| if digits.chars().all(|c| c == '0') { Ok(0) } else { Err(e) }).ok()?;
        let scale = frac.len() as i32 - exp;
        let s = if scale < 0 {
            m = m.checked_mul(pow10(scale.unsigned_abs())?)?;
            0
        } else {
            scale as u32
        };
        if s > MAX_SCALE {
            return None;
        }
        Some(Dec { m: if neg { -m } else { m }, s })
    }

    pub fn f64(self) -> f64 {
        self.text().parse().unwrap_or(0.0)
    }

    /// Both at the larger of the two scales.
    fn align(self, o: Dec) -> Option<(i128, i128, u32)> {
        let s = self.s.max(o.s);
        Some((self.m.checked_mul(pow10(s - self.s)?)?, o.m.checked_mul(pow10(s - o.s)?)?, s))
    }

    pub fn add(self, o: Dec) -> Option<Dec> {
        let (a, b, s) = self.align(o)?;
        Some(Dec { m: a.checked_add(b)?, s })
    }

    pub fn sub(self, o: Dec) -> Option<Dec> {
        self.add(Dec { m: o.m.checked_neg()?, s: o.s })
    }

    /// `self / o` rounded half away from zero to `places` decimals.
    pub fn div(self, o: Dec, places: u32) -> Option<Dec> {
        let (a, b, _) = self.align(o)?;
        if b == 0 {
            return None;
        }
        let n = a.checked_mul(pow10(places)?)?;
        Some(Dec { m: div_round(n, b)?, s: places })
    }

    /// The same value with `places` decimals (rounded half away from zero).
    pub fn round(self, places: u32) -> Dec {
        if places >= self.s {
            return match pow10(places - self.s).and_then(|p| self.m.checked_mul(p)) {
                Some(m) => Dec { m, s: places },
                None => self,
            };
        }
        match pow10(self.s - places).and_then(|p| div_round(self.m, p)) {
            Some(m) => Dec { m, s: places },
            None => self,
        }
    }

    pub fn cmp(self, o: Dec) -> std::cmp::Ordering {
        match self.align(o) {
            Some((a, b, _)) => a.cmp(&b),
            None => self.f64().total_cmp(&o.f64()),
        }
    }

    /// Plain digits with its own number of decimals (never an exponent).
    pub fn text(self) -> String {
        let neg = if self.m < 0 { "-" } else { "" };
        let mut d = self.m.unsigned_abs().to_string();
        if self.s == 0 {
            return format!("{neg}{d}");
        }
        let s = self.s as usize;
        if d.len() <= s {
            d = format!("{}{d}", "0".repeat(s + 1 - d.len()));
        }
        let (a, b) = d.split_at(d.len() - s);
        format!("{neg}{a}.{b}")
    }
}

fn div_round(n: i128, d: i128) -> Option<i128> {
    let (q, r) = (n.checked_div(d)?, n.checked_rem(d)?);
    let up = r.unsigned_abs().checked_mul(2)? >= d.unsigned_abs();
    let sign = if (n < 0) == (d < 0) { 1 } else { -1 };
    Some(if up { q + sign } else { q })
}

/// Sum and count of `xs`, exactly.
pub fn sum(xs: &[Dec]) -> Option<Dec> {
    xs.iter().try_fold(Dec { m: 0, s: 0 }, |a, x| a.add(*x))
}

pub fn mean(xs: &[Dec], places: u32) -> Option<Dec> {
    if xs.is_empty() {
        return None;
    }
    sum(xs)?.div(Dec { m: xs.len() as i128, s: 0 }, places)
}

/// The sample standard deviation (n − 1). The variance is worked out
/// exactly; only the square root is a float.
pub fn std_dev(xs: &[Dec], places: u32) -> Option<Dec> {
    let n = xs.len() as i128;
    if n < 2 {
        return None;
    }
    let s = xs.iter().map(|x| x.s).max()?;
    let ms: Vec<i128> = xs.iter().map(|x| x.m.checked_mul(pow10(s - x.s)?)).collect::<Option<_>>()?;
    let total = ms.iter().try_fold(0i128, |a, m| a.checked_add(*m))?;
    let squares = ms.iter().try_fold(0i128, |a, m| a.checked_add(m.checked_mul(*m)?))?;
    let num = n.checked_mul(squares)?.checked_sub(total.checked_mul(total)?)?;
    let var = num as f64 / (n * (n - 1)) as f64;
    let sd = var.sqrt() / 10f64.powi(s as i32);
    Dec::parse(&format!("{sd:.*}", places as usize))
}

/// What a table cell says as a number.
#[derive(Debug, Clone, PartialEq)]
pub struct Number {
    pub dec: Dec,
    /// The value as it goes into the paper: a point as the decimal mark, no
    /// thousands separators, otherwise as written (`1.2e-3`, `93.1 ± 0.4`).
    pub text: String,
    /// "%" when the cell had it.
    pub percent: bool,
    /// `93.1 ± 0.4`: the number is the part before the sign.
    pub spread: bool,
}

/// How a column writes its numbers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Style {
    /// `3,14` is three point one four.
    pub decimal_comma: bool,
}

/// Cells that mean "no value".
pub fn is_missing(cell: &str) -> bool {
    matches!(
        cell.trim().to_ascii_lowercase().as_str(),
        "" | "na" | "n/a" | "#n/a" | "nan" | "null" | "none" | "nil" | "-" | "--" | "---" | "\u{2013}" | "\u{2014}" | "?" | "missing" | "inf" | "-inf"
    )
}

fn grouped(s: &str, sep: char, dot: char) -> Option<String> {
    let body = s.strip_prefix(['-', '+']).unwrap_or(s);
    let (int, frac) = match body.split_once(dot) {
        Some((i, f)) => (i, Some(f)),
        None => (body, None),
    };
    let parts: Vec<&str> = int.split(sep).collect();
    let ok = parts.len() > 1
        && (1..=3).contains(&parts[0].len())
        && parts[1..].iter().all(|p| p.len() == 3)
        && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit()))
        && frac.is_none_or(|f| f.chars().all(|c| c.is_ascii_digit()));
    ok.then(|| {
        let sign = if s.starts_with('-') { "-" } else { "" };
        format!("{sign}{}{}", parts.concat(), frac.map(|f| format!(".{f}")).unwrap_or_default())
    })
}

fn plain(s: &str, style: Style) -> Option<(Dec, String)> {
    let s = s.trim().replace(['\u{2212}'], "-");
    if style.decimal_comma {
        if let Some(g) = grouped(&s, '.', ',').filter(|_| s.contains(',') || s.matches('.').count() > 1) {
            return Some((Dec::parse(&g)?, g));
        }
        if s.matches(',').count() == 1 && !s.contains('.') {
            let t = s.replace(',', ".");
            return Some((Dec::parse(&t)?, t));
        }
    } else if s.contains(',') {
        let g = grouped(&s, ',', '.')?;
        return Some((Dec::parse(&g)?, g));
    }
    let d = Dec::parse(&s)?;
    Some((d, s.strip_prefix('+').unwrap_or(&s).to_string()))
}

/// Reads a cell: `93.1`, `93,1` (with a decimal comma), `1,234.5`, `12 %`,
/// `1.2e-3`, `93.1 ± 0.4`. `None` for text and for missing values.
pub fn parse_number(cell: &str, style: Style) -> Option<Number> {
    let c = cell.trim().trim_matches(['\u{a0}', '\u{202f}']);
    if is_missing(c) {
        return None;
    }
    let (c, percent) = match c.strip_suffix('%') {
        Some(r) => (r.trim_end().trim_end_matches('\\'), true),
        None => (c, false),
    };
    for sign in ["\u{b1}", "+/-", "+-"] {
        if let Some((a, b)) = c.split_once(sign) {
            let (dec, ta) = plain(a, style)?;
            let (_, tb) = plain(b.trim().trim_end_matches('%'), style)?;
            return Some(Number { dec, text: format!("{ta} \u{b1} {tb}"), percent, spread: true });
        }
    }
    let (dec, text) = plain(c, style)?;
    Some(Number { dec, text, percent, spread: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Dec {
        Dec::parse(s).unwrap_or_else(|| panic!("{s}"))
    }

    #[test]
    fn decimals_keep_their_digits() {
        for (s, t) in [("12", "12"), ("-3.50", "-3.50"), (".5", "0.5"), ("1.2e-3", "0.0012"), ("4e2", "400"), ("0", "0"), ("0.00", "0.00"), ("\u{2212}7", "-7")] {
            assert_eq!(d(s).text(), t, "{s}");
        }
        for bad in ["", ".", "-", "1.2.3", "abc", "1e", "1e-99", "0x10"] {
            assert!(Dec::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn arithmetic_is_exact_where_floats_are_not() {
        assert_eq!(d("0.1").add(d("0.2")).unwrap().text(), "0.3");
        assert_eq!(d("93.1").sub(d("91.45")).unwrap().text(), "1.65");
        assert_eq!(mean(&[d("2.5"), d("2.6")], 2).unwrap().text(), "2.55");
        // 2.675 is below the half in binary; here it rounds up as it should.
        assert_eq!(d("2.675").round(2).text(), "2.68");
        assert_eq!(d("-2.675").round(2).text(), "-2.68");
        assert_eq!(d("1").div(d("3"), 4).unwrap().text(), "0.3333");
        assert!(d("1").div(d("0"), 2).is_none());
        assert_eq!(std_dev(&[d("2"), d("4"), d("4"), d("4"), d("5"), d("5"), d("7"), d("9")], 3).unwrap().text(), "2.138");
        assert_eq!(std_dev(&[d("1.5"), d("1.5")], 2).unwrap().text(), "0.00");
        assert!(std_dev(&[d("1")], 2).is_none());
    }

    #[test]
    fn cells() {
        let p = |s: &str| parse_number(s, Style::default());
        let c = |s: &str| parse_number(s, Style { decimal_comma: true });
        assert_eq!(p("93.10").unwrap().text, "93.10");
        assert_eq!(p("1,234.5").unwrap().text, "1234.5");
        assert!(p("1,23").is_none(), "not a thousands group");
        assert!(p("12 %").unwrap().percent);
        assert_eq!(p("93.1 ± 0.4").unwrap().text, "93.1 ± 0.4");
        assert_eq!(p("93.1+/-0.4").unwrap().dec, d("93.1"));
        assert_eq!(p("1.2E-3").unwrap().dec, d("0.0012"));
        assert_eq!(c("3,14").unwrap().text, "3.14");
        assert_eq!(c("1.234,5").unwrap().text, "1234.5");
        assert_eq!(c("12").unwrap().text, "12");
        for m in ["", "NA", "n/a", "NaN", "-", "?"] {
            assert!(p(m).is_none() && is_missing(m), "{m}");
        }
        assert!(p("v1.2").is_none());
        assert!(p("2024-03-01").is_none());
    }
}
