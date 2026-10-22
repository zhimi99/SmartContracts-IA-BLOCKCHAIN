// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {CommonBase} from "forge-std/Base.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {BaseTest} from "./Base.t.sol";
import {LeaseManager} from "../src/LeaseManager.sol";

interface ILeaseFixture {
    function openActiveLease(uint128 deposit) external returns (uint256 leaseId);
}

/// @notice Ejecuta secuencias aleatorias de operaciones del oráculo sobre varios arriendos.
contract LeaseHandler is CommonBase, StdUtils {
    LeaseManager public immutable LEASES;
    address public immutable ORACLE;
    ILeaseFixture public immutable FIXTURE;

    uint256[] public leaseIds;
    uint256 public activatedDeposits;

    constructor(LeaseManager leases, address oracle, ILeaseFixture fixture) {
        LEASES = leases;
        ORACLE = oracle;
        FIXTURE = fixture;
    }

    function openLease(uint128 deposit) external {
        uint256 leaseId = FIXTURE.openActiveLease(uint128(bound(deposit, 0, 10_000_000_00)));
        leaseIds.push(leaseId);
        activatedDeposits += LEASES.getLease(leaseId).terms.deposit;
    }

    function pay(uint256 seed, uint32 lateDays) external {
        if (leaseIds.length == 0) return;
        uint256 leaseId = leaseIds[seed % leaseIds.length];
        LeaseManager.Lease memory lease = LEASES.getLease(leaseId);
        if (!_open(lease.status) || lease.paidPeriods >= lease.terms.periods) return;

        uint64 due = lease.terms.startsAt + uint64(lease.paidPeriods) * 30 days;
        vm.prank(ORACLE);
        LEASES.recordPayment(leaseId, due, due + uint64(bound(lateDays, 0, 90)) * 1 days);
    }

    function terminate(uint256 seed) external {
        if (leaseIds.length == 0) return;
        uint256 leaseId = leaseIds[seed % leaseIds.length];
        if (!_open(LEASES.getLease(leaseId).status)) return;
        vm.prank(ORACLE);
        LEASES.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
    }

    function leaseCount() external view returns (uint256) {
        return leaseIds.length;
    }

    function _open(LeaseManager.Status status) private pure returns (bool) {
        return status == LeaseManager.Status.Active || status == LeaseManager.Status.Delinquent;
    }
}

contract LeaseManagerInvariantTest is BaseTest {
    LeaseHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LeaseHandler(d.leaseManager, oracle, ILeaseFixture(address(this)));
        targetContract(address(handler));
    }

    /// @dev Usado por el handler: crea, firma y activa un arriendo con el depósito dado.
    function openActiveLease(uint128 deposit) external returns (uint256 leaseId) {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.deposit = deposit;
        vm.prank(oracle);
        leaseId = d.leaseManager.createLease(t, uids);
        _signBoth(leaseId);
        vm.prank(oracle);
        d.leaseManager.activate(leaseId);
    }

    /// @notice El contrato custodia exactamente los depósitos de los arriendos vigentes.
    function invariant_CustodiaIgualADepositosVigentes() public view {
        uint256 expected;
        for (uint256 i; i < handler.leaseCount(); ++i) {
            LeaseManager.Lease memory lease = d.leaseManager.getLease(handler.leaseIds(i));
            if (lease.status == LeaseManager.Status.Active || lease.status == LeaseManager.Status.Delinquent)
            {
                expected += lease.terms.deposit;
            }
        }
        assertEq(d.guaranteeToken.balanceOf(address(d.leaseManager)), expected);
    }

    /// @notice Solo se emite token de garantía al activar: la oferta total es la suma de depósitos activados.
    function invariant_OfertaIgualADepositosActivados() public view {
        assertEq(d.guaranteeToken.totalSupply(), handler.activatedDeposits());
    }

    /// @notice Lo liquidado nunca sale del sistema: custodia + partes = oferta total.
    function invariant_ConservacionDelToken() public view {
        uint256 held = d.guaranteeToken.balanceOf(address(d.leaseManager))
            + d.guaranteeToken.balanceOf(landlord) + d.guaranteeToken.balanceOf(tenant);
        assertEq(held, d.guaranteeToken.totalSupply());
    }
}
