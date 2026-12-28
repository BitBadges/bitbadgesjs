import type { NumberType } from '@/common/string-numbers.js';
import { assertValidTransferDigest } from '@/core/transfer-digest.js';
import { QueryGetVoteRequest, QueryGetVotesRequest } from '@/proto/tokenization/query_pb.js';

export interface GetVotesQueryParams {
  collectionId: NumberType;
  approvalLevel: string;
  approverAddress?: string;
  approvalId: string;
  proposalId: string;
  /** Optional 64-char lowercase hex canonical transfer digest for payload-bound voting challenges. */
  transferDigest?: string;
}

export interface GetVoteQueryParams extends GetVotesQueryParams {
  voterAddress: string;
}

/**
 * Generates the gRPC-Gateway REST endpoint for `tokenization.Query/GetVote`,
 * forwarding the optional `transferDigest` query parameter when provided.
 *
 * Note: requires a non-empty `approverAddress` because empty path segments (`//`)
 * cannot be routed cleanly over Cosmos LCD/gRPC-Gateway. For collection-level approvals
 * (`approverAddress === ""`), use {@link buildQueryGetVoteRequest} over gRPC/ABCI instead.
 *
 * @category Node REST API
 */
export function generateEndpointGetVote(params: GetVoteQueryParams): string {
  if (!params.approverAddress) {
    throw new Error(
      'generateEndpointGetVote requires a non-empty approverAddress for REST path routing; for collection-level approvals (empty approverAddress), use buildQueryGetVoteRequest over gRPC/ABCI instead'
    );
  }
  const approver = encodeURIComponent(params.approverAddress);
  const base =
    `/bitbadges/bitbadgeschain/tokenization/get_vote` +
    `/${encodeURIComponent(params.collectionId.toString())}` +
    `/${encodeURIComponent(params.approvalLevel)}` +
    `/${approver}` +
    `/${encodeURIComponent(params.approvalId)}` +
    `/${encodeURIComponent(params.proposalId)}` +
    `/${encodeURIComponent(params.voterAddress)}`;
  if (params.transferDigest !== undefined && params.transferDigest !== '') {
    assertValidTransferDigest(params.transferDigest);
    return `${base}?transferDigest=${encodeURIComponent(params.transferDigest)}`;
  }
  return base;
}

/**
 * Generates the gRPC-Gateway REST endpoint for `tokenization.Query/GetVotes`,
 * forwarding the optional `transferDigest` query parameter when provided.
 *
 * Note: requires a non-empty `approverAddress` because empty path segments (`//`)
 * cannot be routed cleanly over Cosmos LCD/gRPC-Gateway. For collection-level approvals
 * (`approverAddress === ""`), use {@link buildQueryGetVotesRequest} over gRPC/ABCI instead.
 *
 * @category Node REST API
 */
export function generateEndpointGetVotes(params: GetVotesQueryParams): string {
  if (!params.approverAddress) {
    throw new Error(
      'generateEndpointGetVotes requires a non-empty approverAddress for REST path routing; for collection-level approvals (empty approverAddress), use buildQueryGetVotesRequest over gRPC/ABCI instead'
    );
  }
  const approver = encodeURIComponent(params.approverAddress);
  const base =
    `/bitbadges/bitbadgeschain/tokenization/get_votes` +
    `/${encodeURIComponent(params.collectionId.toString())}` +
    `/${encodeURIComponent(params.approvalLevel)}` +
    `/${approver}` +
    `/${encodeURIComponent(params.approvalId)}` +
    `/${encodeURIComponent(params.proposalId)}`;
  if (params.transferDigest !== undefined && params.transferDigest !== '') {
    assertValidTransferDigest(params.transferDigest);
    return `${base}?transferDigest=${encodeURIComponent(params.transferDigest)}`;
  }
  return base;
}

/**
 * Constructs a `tokenization.QueryGetVoteRequest` protobuf message, validating and
 * forwarding the optional `transferDigest` when provided.
 *
 * @category Node REST API
 */
export function buildQueryGetVoteRequest(params: GetVoteQueryParams): QueryGetVoteRequest {
  if (params.transferDigest !== undefined && params.transferDigest !== '') {
    assertValidTransferDigest(params.transferDigest);
  }
  return new QueryGetVoteRequest({
    collectionId: params.collectionId.toString(),
    approvalLevel: params.approvalLevel,
    approverAddress: params.approverAddress ?? '',
    approvalId: params.approvalId,
    proposalId: params.proposalId,
    voterAddress: params.voterAddress,
    ...(params.transferDigest !== undefined ? { transferDigest: params.transferDigest } : {})
  });
}

/**
 * Constructs a `tokenization.QueryGetVotesRequest` protobuf message, validating and
 * forwarding the optional `transferDigest` when provided.
 *
 * @category Node REST API
 */
export function buildQueryGetVotesRequest(params: GetVotesQueryParams): QueryGetVotesRequest {
  if (params.transferDigest !== undefined && params.transferDigest !== '') {
    assertValidTransferDigest(params.transferDigest);
  }
  return new QueryGetVotesRequest({
    collectionId: params.collectionId.toString(),
    approvalLevel: params.approvalLevel,
    approverAddress: params.approverAddress ?? '',
    approvalId: params.approvalId,
    proposalId: params.proposalId,
    ...(params.transferDigest !== undefined ? { transferDigest: params.transferDigest } : {})
  });
}
