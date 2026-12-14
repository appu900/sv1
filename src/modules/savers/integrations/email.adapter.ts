import { Injectable } from '@nestjs/common';
import { EmailQueueService } from '../../../common/email/email-queue.service';
import { SaversEmail, SaversReceiptEmail, SaversRecallEmail } from './ports';

@Injectable()
export class SaversEmailAdapter implements SaversEmail {
  constructor(private readonly emails: EmailQueueService) {}

  receipt(email: string, data: SaversReceiptEmail): Promise<void> {
    return this.emails.queueSaversReceiptEmail(email, data);
  }

  recall(email: string, data: SaversRecallEmail): Promise<void> {
    return this.emails.queueSaversRecallEmail(email, data);
  }
}
