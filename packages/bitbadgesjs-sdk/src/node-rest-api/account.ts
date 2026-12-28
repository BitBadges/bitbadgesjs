export function generateEndpointAccount(address: string) {
  return `/cosmos/auth/v1beta1/accounts/${address}`;
}

/* eslint-disable camelcase */
export interface BaseAccountPayload {
  address?: string;
  pub_key?: {
    '@type'?: string;
    key: string;
  };
  account_number?: string;
  sequence?: string;
}

export interface AccountResponse {
  account: BaseAccountPayload & {
    '@type'?: string;
    base_account?: BaseAccountPayload;
    base_vesting_account?: {
      base_account?: BaseAccountPayload;
    };
  };
}
