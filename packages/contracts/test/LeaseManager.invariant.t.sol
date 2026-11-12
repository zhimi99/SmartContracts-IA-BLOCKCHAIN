// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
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
    IERC20 public immutable GUARANTEE;

    uint256[] public leaseIds;
    uint256 public activatedDeposits;
    /// @dev Multas que el handler calcula por su cuenta, por arriendo.
    mapping(uint256 leaseId => uint256) public fees;
    /// @dev Terminaciones en que el arrendador no recibió min(depósito, canon impago + multas) (ADR 0026).
    uint256 public badSettlements;

    constructor(LeaseManager leases, address oracle, ILeaseFixture fixture, IERC20 guarantee) {
        LEASES = leases;
        ORACLE = oracle;
        FIXTURE = fixture;
        GUARANTEE = guarantee;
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

        uint64 due = _due(lease, lease.paidPeriods);
        uint64 paidAt = due + uint64(bound(lateDays, 0, 90)) * 1 days;
        if (block.timestamp < paidAt) vm.warp(paidAt);
        vm.prank(ORACLE);
        LEASES.recordPayment(leaseId, due, paidAt);
        if (paidAt > uint256(due) + uint256(lease.terms.graceDays) * 1 days) {
            fees[leaseId] += uint256(lease.terms.rent) * lease.terms.lateFeeBps / 10_000;
        }
    }

    function wait(uint16 numDays) external {
        vm.warp(block.timestamp + bound(numDays, 0, 60) * 1 days);
    }

    function terminate(uint256 seed) external {
        if (leaseIds.length == 0) return;
        uint256 leaseId = leaseIds[seed % leaseIds.length];
        LeaseManager.Lease memory lease = LEASES.getLease(leaseId);
        if (!_open(lease.status)) return;

        uint256 overdue;
        for (uint32 p = lease.paidPeriods; p < lease.terms.periods; ++p) {
            if (_due(lease, p) <= block.timestamp) ++overdue;
        }
        uint256 owed = overdue * lease.terms.rent + fees[leaseId];
        uint256 expected = owed < lease.terms.deposit ? owed : lease.terms.deposit;

        uint256 before = GUARANTEE.balanceOf(lease.terms.landlord);
        vm.prank(ORACLE);
        LEASES.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        if (GUARANTEE.balanceOf(lease.terms.landlord) - before != expected) ++badSettlements;
    }

    function leaseCount() external view returns (uint256) {
        return leaseIds.length;
    }

    /// @dev El mismo calendario que fija el fixture: un vencimiento cada 30 días desde el inicio.
    function _due(LeaseManager.Lease memory lease, uint32 period) private pure returns (uint64) {
        return lease.terms.startsAt + uint64(period) * 30 days;
    }

    function _open(LeaseManager.Status status) private pure returns (bool) {
        return status == LeaseManager.Status.Active || status == LeaseManager.Status.Delinquent;
    }
}

contract LeaseManagerInvariantTest is BaseTest {
    LeaseHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LeaseHandler(
            d.leaseManager, oracle, ILeaseFixture(address(this)), IERC20(address(d.guaranteeToken))
        );
        targetContract(address(handler));
    }

    /// @dev Usado por el handler: crea, firma y activa un arriendo con el depósito dado.
    function openActiveLease(uint128 deposit) external returns (uint256 leaseId) {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.deposit = deposit;
        // Los arriendos que se abren más tarde en la secuencia empiezan en el bloque actual.
        t.startsAt = uint64(block.timestamp);
        t.endsAt = t.startsAt + 365 days;
        uint64[] memory schedule = new uint64[](t.periods);
        for (uint32 p; p < t.periods; ++p) {
            schedule[p] = t.startsAt + uint64(p) * 30 days;
        }
        vm.prank(oracle);
        leaseId = d.leaseManager.createLease(t, schedule, uids);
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

    /// @notice Al terminar, el arrendador recibe exactamente min(depósito, canon impago + multas) (H-01).
    function invariant_LiquidacionCubreCanonImpagoYMultas() public view {
        assertEq(handler.badSettlements(), 0);
    }

    /// @notice Lo liquidado nunca sale del sistema: custodia + partes = oferta total.
    function invariant_ConservacionDelToken() public view {
        uint256 held = d.guaranteeToken.balanceOf(address(d.leaseManager))
            + d.guaranteeToken.balanceOf(landlord) + d.guaranteeToken.balanceOf(tenant);
        assertEq(held, d.guaranteeToken.totalSupply());
    }
}
