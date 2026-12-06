use precision_math::score;

fn main() {
    let cases = [
        (6_952_000_000u64, 6_952_000_000u64, 1_000_000u64, 150u32),
        (7_091_040_000, 6_952_000_000, 1_000_000, 150),
        (10_428_000_000, 6_952_000_000, 1_000_000, 150),
        (1, u64::MAX, 1_000_000, 1),
        (10_000_000_000, 10_000_000_000, 1, 600),
        (10_150_000_000, 10_000_000_000, 2_500_000, 600),
    ];
    println!("[");
    for (i, (target, settle, stake, sigma)) in cases.iter().enumerate() {
        let scored = score(*target, *settle, *stake, *sigma, 2_500, 15_000).unwrap();
        let comma = if i + 1 == cases.len() { "" } else { "," };
        println!(
            "  {{\"target\":\"{target}\",\"settle\":\"{settle}\",\"stake\":\"{stake}\",\"sigma\":{sigma},\"z\":\"{}\",\"expNeg\":\"{}\",\"bonusBps\":{},\"weight\":\"{}\"}}{comma}",
            scored.z_fp, scored.exp_neg_fp, scored.bonus_bps, scored.weight
        );
    }
    println!("]");
}
