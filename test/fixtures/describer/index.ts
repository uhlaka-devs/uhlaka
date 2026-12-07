/** Describes each picture it is given by its name, after looking at it; one it cannot see gets nothing. For the tests (ADR 0119). */
type Host = import('../../../src/site/extension-runner.ts').ExtensionHost;

export const actions = {
  async library(input: { pictures: { src: string; name: string }[]; language: string }, host: Host) {
    const pictures = [];
    for (const one of input.pictures) {
      const seen = await host.picture(one.src);
      if (seen && !one.name.includes('blind')) pictures.push({ src: one.src, alt: `A picture of ${one.name.replace(/\.\w+$/, '')} (${input.language})` });
    }
    return { pictures };
  },
};
