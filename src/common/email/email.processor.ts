import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { EmailService } from './email.service';
import { EMAIL_QUEUE_NAME, EmailJobData, emailForLog } from './email.constants';


@Processor(EMAIL_QUEUE_NAME)
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly emailService: EmailService) {
    super();
  }

  async process(job: Job<EmailJobData>): Promise<void> {
    const { data } = job;
    this.logger.log(
      `Processing ${data.type} email for ${emailForLog(data)} (attempt ${job.attemptsMade + 1})`,
    );

    await this.emailService.send(data);
  }
}
