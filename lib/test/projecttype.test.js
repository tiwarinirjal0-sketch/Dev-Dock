import { projectDetector } from "../../services/core/projectDetector.js";
import { ProjectTypeDetector } from "../../services/core/projectTypeDetector.js";
import test from "node:test"
import assert from "node:assert";
test("should return the correct config file", async () => {

    
   assert.equal(await ProjectTypeDetector("/home/nirjal/Projects/my-projects/devdock2/deployed-projects/79fdae6c-9176-45c5-b050-61833cd7b908"),"package.json" || "DockerFile")
});