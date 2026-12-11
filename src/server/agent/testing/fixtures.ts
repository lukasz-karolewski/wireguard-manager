import fs from "node:fs";
import path from "node:path";

const fixturesDir = path.resolve(__dirname, "../../../../protocol/fixtures");

export const readFixture = (name: string) => fs.readFileSync(path.join(fixturesDir, name), "utf8");
export const readJsonFixture = <T = unknown>(name: string): T => JSON.parse(readFixture(name)) as T;
