// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";
import {BaseTest} from "./Base.t.sol";
import {LeaseManager} from "../src/LeaseManager.sol";
import {Roles} from "../src/Roles.sol";

/// @notice El `LeaseManager` desplegado como registro, sin módulo de pagos (ADR 0030): la configuración por
///         defecto del despliegue. Registra cada contrato aprobado y su ciclo de vida sin mover ningún valor.
contract LeaseManagerRegistroTest is BaseTest {
    function _paymentsEnabled() internal pure override returns (bool) {
        return false;
    }

    // ---------------------------------------------------------------- despliegue

    function test_DespliegueSinTokenDeGarantia() public view {
        assertFalse(d.paymentsEnabled);
        assertFalse(d.leaseManager.paymentsEnabled());
        assertEq(address(d.guaranteeToken), address(0));
    }

    function test_ElOraculoNoTienePermisoSobreLasFuncionesDePagos() public view {
        bytes4[3] memory selectors = [
            LeaseManager.recordPayment.selector,
            LeaseManager.markDelinquent.selector,
            LeaseManager.settleDebt.selector
        ];
        for (uint256 i; i < selectors.length; ++i) {
            (bool allowed,) = d.manager.canCall(oracle, address(d.leaseManager), selectors[i]);
            assertFalse(allowed);
        }
        (bool canCreate,) =
            d.manager.canCall(oracle, address(d.leaseManager), LeaseManager.createLease.selector);
        assertTrue(canCreate);
    }

    // ---------------------------------------------------------------- ciclo de vida del registro

    function test_RegistraElContratoAprobadoSinCustodiarDeposito() public {
        uint256 leaseId = _createLease();
        _signBoth(leaseId);

        vm.expectEmit(address(d.leaseManager));
        emit LeaseManager.LeaseActivated(leaseId, 0);
        vm.prank(oracle);
        d.leaseManager.activate(leaseId);

        LeaseManager.Lease memory lease = d.leaseManager.getLease(leaseId);
        assertEq(uint8(lease.status), uint8(LeaseManager.Status.Active));
        assertTrue(lease.landlordSigned && lease.tenantSigned);
        assertEq(d.leaseManager.ownerOf(leaseId), landlord);
        assertTrue(d.leaseManager.locked(leaseId));
        assertEq(d.leaseManager.getSchedule(leaseId).length, PERIODS);
    }

    function test_TerminarSoloRegistraElMotivo() public {
        uint256 leaseId = _activeLease();
        // Con pagos, tres meses impagos se cobrarían del depósito; en el registro no hay nada que liquidar.
        vm.warp(_dueAt(2) + 1);

        vm.expectEmit(address(d.leaseManager));
        emit LeaseManager.LeaseTerminated(leaseId, LeaseManager.TerminationReason.Breach, 0, 0);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.Breach);

        LeaseManager.Lease memory lease = d.leaseManager.getLease(leaseId);
        assertEq(uint8(lease.status), uint8(LeaseManager.Status.Terminated));
        assertEq(lease.debt, 0);
    }

    function test_FinDePlazoSigueExigiendoElPlazoCumplido() public {
        uint256 leaseId = _activeLease();
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.TermNotOver.selector, leaseId));
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.EndOfTerm);

        vm.warp(startsAt + 365 days);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.EndOfTerm);
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Terminated));
    }

    function test_OutstandingDevuelveCeros() public {
        uint256 leaseId = _activeLease();
        vm.warp(_dueAt(5) + 1);
        (uint32 overdue, uint128 unpaid, uint128 debt) = d.leaseManager.outstanding(leaseId);
        assertEq(overdue, 0);
        assertEq(unpaid, 0);
        assertEq(debt, 0);
    }

    // ---------------------------------------------------------------- funciones de pagos

    function test_SinPermisoElOraculoNoRegistraPagos() public {
        uint256 leaseId = _activeLease();
        vm.warp(_dueAt(0) + 1);
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, oracle));
        d.leaseManager.recordPayment(leaseId, _dueAt(0), _dueAt(0));
    }

    /// @dev Aunque el administrador concediera el permiso por error, el contrato no lleva pagos.
    function test_LasFuncionesDePagosRevierten() public {
        uint256 leaseId = _activeLease();
        bytes4[] memory selectors = new bytes4[](3);
        selectors[0] = LeaseManager.recordPayment.selector;
        selectors[1] = LeaseManager.markDelinquent.selector;
        selectors[2] = LeaseManager.settleDebt.selector;
        vm.prank(admin);
        d.manager.setTargetFunctionRole(address(d.leaseManager), selectors, Roles.ORACLE);

        vm.warp(_dueAt(0) + 30 days);
        vm.startPrank(oracle);
        vm.expectRevert(LeaseManager.PaymentsDisabled.selector);
        d.leaseManager.recordPayment(leaseId, _dueAt(0), _dueAt(0));
        vm.expectRevert(LeaseManager.PaymentsDisabled.selector);
        d.leaseManager.markDelinquent(leaseId, _dueAt(0));
        vm.expectRevert(LeaseManager.PaymentsDisabled.selector);
        d.leaseManager.settleDebt(leaseId, 1);
        vm.stopPrank();
    }
}
