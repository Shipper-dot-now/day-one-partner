// Creates, migrates and empties the e2e database before the API starts, so
// every run begins from the same blank slate.
import { prepareTestDatabase, resetDatabase } from "@dop/db/testing";

await resetDatabase(await prepareTestDatabase("e2e"));
