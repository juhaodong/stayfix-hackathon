import { Module } from "@nestjs/common";
import { StreamController } from "./stream.controller.js";
import { StreamRefsService } from "./stream-refs.js";
import { StreamService } from "./stream.service.js";

@Module({
  controllers: [StreamController],
  providers: [StreamService, StreamRefsService],
  exports: [StreamService],
})
export class StreamModule {}
