// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {Test} from "forge-std/Test.sol";
import {
    AttestationRequest,
    AttestationRequestData,
    RevocationRequest,
    RevocationRequestData
} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {DeployGobernanza} from "../script/DeployGobernanza.s.sol";
import {LeaseManager} from "../src/LeaseManager.sol";

/// @notice Entorno común: despliegue completo con el mismo script de producción.
abstract contract BaseTest is Test {
    uint128 internal constant RENT = 450_00; // USD 450,00
    uint128 internal constant DEPOSIT = 900_00; // USD 900,00
    uint32 internal constant PERIODS = 12;
    uint16 internal constant GRACE_DAYS = 5;
    uint16 internal constant LATE_FEE_BPS = 500; // 5%

    DeployGobernanza.Deployment internal d;
    address internal admin = makeAddr("adminBemani");
    address internal oracle = makeAddr("oraculo");
    address internal landlord;
    uint256 internal landlordKey;
    address internal tenant;
    uint256 internal tenantKey;
    uint64 internal startsAt;

    function setUp() public virtual {
        (landlord, landlordKey) = makeAddrAndKey("arrendador");
        (tenant, tenantKey) = makeAddrAndKey("arrendatario");
        vm.warp(1_798_761_600); // 2027-01-01
        startsAt = uint64(block.timestamp);

        DeployGobernanza deployer = new DeployGobernanza();
        d = deployer.deploy(address(deployer), admin, oracle, _paymentsEnabled());
    }

    /// @dev Las pruebas del módulo de pagos lo despliegan; las del registro (ADR 0030) lo dejan apagado.
    function _paymentsEnabled() internal pure virtual returns (bool) {
        return true;
    }

    function _terms() internal view returns (LeaseManager.Terms memory) {
        return LeaseManager.Terms({
            landlord: landlord,
            tenant: tenant,
            rent: RENT,
            deposit: DEPOSIT,
            startsAt: startsAt,
            endsAt: startsAt + 365 days,
            periods: PERIODS,
            graceDays: GRACE_DAYS,
            lateFeeBps: LATE_FEE_BPS,
            policyVersion: 1
        });
    }

    function _attest(address recipient, bytes32 docHash) internal returns (bytes32 uid) {
        vm.prank(oracle);
        uid = d.eas
            .attest(
                AttestationRequest({
                    schema: d.documentSchema,
                    data: AttestationRequestData({
                        recipient: recipient,
                        expirationTime: 0,
                        revocable: true,
                        refUID: bytes32(0),
                        data: abi.encode(docHash, uint8(1), uint16(9_500), bytes32("idp-v1")),
                        value: 0
                    })
                })
            );
    }

    function _revoke(bytes32 uid) internal {
        vm.prank(oracle);
        d.eas
            .revoke(
                RevocationRequest({
                    schema: d.documentSchema, data: RevocationRequestData({uid: uid, value: 0})
                })
            );
    }

    function _bothPartyAttestations() internal returns (bytes32[] memory uids) {
        uids = new bytes32[](2);
        uids[0] = _attest(landlord, keccak256("certificado-propiedad"));
        uids[1] = _attest(tenant, keccak256("cedula-arrendatario"));
    }

    function _createLease() internal returns (uint256 leaseId) {
        bytes32[] memory uids = _bothPartyAttestations();
        vm.prank(oracle);
        leaseId = d.leaseManager.createLease(_terms(), _schedule(), uids);
    }

    function _signature(uint256 key, uint256 leaseId) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d.leaseManager.signingDigest(leaseId));
        return abi.encodePacked(r, s, v);
    }

    function _signBoth(uint256 leaseId) internal {
        bytes memory landlordSig = _signature(landlordKey, leaseId);
        bytes memory tenantSig = _signature(tenantKey, leaseId);
        vm.startPrank(oracle);
        d.leaseManager.sign(leaseId, landlordSig);
        d.leaseManager.sign(leaseId, tenantSig);
        vm.stopPrank();
    }

    function _activeLease() internal returns (uint256 leaseId) {
        leaseId = _createLease();
        _signBoth(leaseId);
        vm.prank(oracle);
        d.leaseManager.activate(leaseId);
    }

    function _dueAt(uint32 period) internal view returns (uint64) {
        return startsAt + uint64(period) * 30 days;
    }

    /// @dev Calendario de `_terms()`: un vencimiento cada 30 días desde el inicio.
    function _schedule() internal view returns (uint64[] memory schedule) {
        schedule = new uint64[](PERIODS);
        for (uint32 p; p < PERIODS; ++p) {
            schedule[p] = _dueAt(p);
        }
    }

    /// @dev Registra el pago del período en la fecha dada, avanzando el reloj si hace falta: el contrato no
    ///      acepta pagos con fecha futura.
    function _pay(uint256 leaseId, uint32 period, uint64 paidAt) internal {
        if (block.timestamp < paidAt) vm.warp(paidAt);
        vm.prank(oracle);
        d.leaseManager.recordPayment(leaseId, _dueAt(period), paidAt);
    }
}
