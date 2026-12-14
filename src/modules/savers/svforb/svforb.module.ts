import { Global, Module } from '@nestjs/common';
import { SvforbApiAdapter, SVFORB_API } from './svforb.api';
import { SvforbHttpClient } from './svforb-http.client';

/** The svforb adapter (one HTTP client, one typed API). Global so every Savers feature can inject `SVFORB_API`. */
@Global()
@Module({
  providers: [SvforbHttpClient, SvforbApiAdapter, { provide: SVFORB_API, useExisting: SvforbApiAdapter }],
  exports: [SVFORB_API, SvforbHttpClient],
})
export class SvforbModule {}
