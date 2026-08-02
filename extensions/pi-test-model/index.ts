import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { TestModelRegister } from "../../src/feature/model/test_model.ts";

export default function Register(pi: ExtensionAPI): void {
	TestModelRegister(pi);
}
