import { Module } from "@nestjs/common";
import { ReadModule } from "../read/read.module.js";
import { DecisionsController } from "./decisions.controller.js";
import { DecisionsService } from "./decisions.service.js";

/** Decisions. DocumentsService is global (DocumentsModule); the owner portal's sentences come from ReadModule. */
@Module({ imports: [ReadModule], providers: [DecisionsService], controllers: [DecisionsController] })
export class DecisionsModule {}
