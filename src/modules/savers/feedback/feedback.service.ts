import { Inject, Injectable } from '@nestjs/common';
import { toConsumerRef } from '../common/consumer-ref';
import { OrderStatusCache } from '../orders/order-status-cache';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbIssueCreateRequest } from '../svforb/svforb.types';

/**
 * V5: report a problem (C12.2) with optional photos, and rate collected food (five forks). Thin proxies to svforb;
 * its rules (purchaser / food recipient only, report window, one open issue per order) and errors pass through.
 */
@Injectable()
export class FeedbackService {
  constructor(
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    private readonly statusCache: OrderStatusCache,
  ) {}

  async createIssue(userId: string, orderId: string, body: SvforbIssueCreateRequest) {
    const payload: SvforbIssueCreateRequest = { reason: body.reason, details: body.details };
    if (body.photoUploadIds?.length) payload.photoUploadIds = body.photoUploadIds;
    const issue = await this.svforb.createIssue({ ref: toConsumerRef(userId) }, orderId, payload);
    await this.statusCache.invalidate(orderId);
    return issue;
  }

  presign(userId: string, contentType: string) {
    return this.svforb.presignUpload({ ref: toConsumerRef(userId) }, contentType);
  }

  rate(userId: string, lineId: string, score: number) {
    return this.svforb.rateLine({ ref: toConsumerRef(userId) }, lineId, score);
  }
}
