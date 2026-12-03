import { Module } from "@nestjs/common";
import { AiController } from "./ai.controller";

// The model proxy's route; ModelProxy and RunTokens come from the core module.
@Module({ controllers: [AiController] })
export class AiModule {}
