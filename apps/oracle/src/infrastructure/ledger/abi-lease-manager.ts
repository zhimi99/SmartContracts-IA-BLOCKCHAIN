import { parseAbi } from "viem";

/** Fragmento del ABI del `LeaseManager` (`packages/contracts/src/LeaseManager.sol`) que usa el oráculo. */
export const ABI_LEASE_MANAGER = parseAbi([
  "struct Terms { address landlord; address tenant; uint128 rent; uint128 deposit; uint64 startsAt; uint64 endsAt; uint32 periods; uint16 graceDays; uint16 lateFeeBps; uint32 policyVersion; }",
  "struct Lease { Terms terms; uint8 status; bool landlordSigned; bool tenantSigned; uint32 paidPeriods; uint128 debt; }",
  "function createLease(Terms terms, bytes32[] attestationUids) returns (uint256 leaseId)",
  "function sign(uint256 leaseId, bytes signature)",
  "function activate(uint256 leaseId)",
  "function recordPayment(uint256 leaseId, uint64 dueAt, uint64 paidAt)",
  "function markDelinquent(uint256 leaseId, uint64 dueAt)",
  "function settleDebt(uint256 leaseId, uint128 amount)",
  "function terminate(uint256 leaseId, uint8 reason)",
  "function getLease(uint256 leaseId) view returns (Lease)",
  "function signingDigest(uint256 leaseId) view returns (bytes32)",
  "event LeaseCreated(uint256 indexed leaseId, address indexed landlord, address indexed tenant, bytes32[] attestations)",
  "event LeaseSigned(uint256 indexed leaseId, address indexed signer)",
  "event LeaseActivated(uint256 indexed leaseId, uint128 deposit)",
  "event PaymentRecorded(uint256 indexed leaseId, uint32 indexed period, uint64 paidAt, uint128 lateFee)",
  "event LeaseDelinquent(uint256 indexed leaseId, uint32 indexed period)",
  "event DebtSettled(uint256 indexed leaseId, uint128 amount)",
  "event LeaseTerminated(uint256 indexed leaseId, uint8 reason, uint128 toLandlord, uint128 toTenant)",
  "error InvalidTerms()",
  "error InvalidAttestation(bytes32 uid)",
  "error MissingPartyAttestation(address party)",
  "error InvalidStatus(uint256 leaseId, uint8 current)",
  "error InvalidSigner(address recovered)",
  "error AlreadySigned(address signer)",
  "error NoPendingPeriods(uint256 leaseId)",
  "error GracePeriodNotOver(uint256 leaseId)",
  "error TermNotOver(uint256 leaseId)",
  "error DebtExceeded(uint256 leaseId, uint128 debt)",
  "error AccessManagedUnauthorized(address caller)",
  "error ECDSAInvalidSignature()",
  "error ECDSAInvalidSignatureLength(uint256 length)",
  "error ECDSAInvalidSignatureS(bytes32 s)",
]);

/** `LeaseManager.Status`, en el mismo orden; `None` no llega al oráculo porque el arriendo ya existe. */
export const ESTADOS_LEASE = ["NINGUNO", "VALIDADO", "FIRMADO", "ACTIVO", "EN_MORA", "TERMINADO"] as const;
