// The generated client types predicate values as a Set, but sends the body
// through JSON.stringify, which writes a Set as {}. The API takes an array.

/** A generated predicate type, with the values as they go on the wire. */
export type WirePredicate<Predicate> = {
  [Key in keyof Predicate]: Key extends "values" ? string[] : Predicate[Key];
};

/** Types a wire predicate as the generated request expects it. */
export function asGeneratedPredicate<Predicate>(
  predicate: WirePredicate<Predicate>,
): Predicate {
  return predicate as unknown as Predicate;
}
