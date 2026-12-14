import { Module, OnModuleInit } from '@nestjs/common';
import { SaversEventHandlerRegistry } from '../events/event-handlers.registry';
import { SaversEventsModule } from '../events/events.module';
import { SaversOrdersModule } from '../orders/orders.module';
import { FeedbackController } from './feedback.controller';
import { FeedbackService } from './feedback.service';
import { IssueUpdatedHandler } from './issue.handlers';

/** V5: problem reports (+ photo upload), ratings, and the "problem report outcome" push. */
@Module({
  imports: [SaversEventsModule, SaversOrdersModule],
  controllers: [FeedbackController],
  providers: [FeedbackService, IssueUpdatedHandler],
})
export class SaversFeedbackModule implements OnModuleInit {
  constructor(
    private readonly registry: SaversEventHandlerRegistry,
    private readonly issueUpdated: IssueUpdatedHandler,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.issueUpdated);
  }
}
