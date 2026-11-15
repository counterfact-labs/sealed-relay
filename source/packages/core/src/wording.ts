/** Keep nouns, verbs, and pronouns in count sentences in agreement. */
export function countForm(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}
