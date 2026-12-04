// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {
    AttestationRequest,
    AttestationRequestData
} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {BaseTest} from "./Base.t.sol";
import {LeaseManager} from "../src/LeaseManager.sol";
import {Roles} from "../src/Roles.sol";
import {IERC5192} from "../src/interfaces/IERC5192.sol";

contract LeaseManagerTest is BaseTest {
    // ---------------------------------------------------------------- flujo completo

    function test_FlujoCompletoDevuelveDepositoIntegro() public {
        uint256 leaseId = _activeLease();
        assertEq(d.guaranteeToken.balanceOf(address(d.leaseManager)), DEPOSIT);
        assertEq(d.leaseManager.ownerOf(leaseId), landlord);
        assertTrue(d.leaseManager.locked(leaseId));

        for (uint32 p; p < PERIODS; ++p) {
            _pay(leaseId, p, _dueAt(p) + 1 days);
        }
        vm.warp(startsAt + 365 days);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.EndOfTerm);

        LeaseManager.Lease memory lease = d.leaseManager.getLease(leaseId);
        assertEq(uint8(lease.status), uint8(LeaseManager.Status.Terminated));
        assertEq(lease.paidPeriods, PERIODS);
        assertEq(d.guaranteeToken.balanceOf(tenant), DEPOSIT);
        assertEq(d.guaranteeToken.balanceOf(address(d.leaseManager)), 0);
    }

    function test_EstadoTrasCadaPaso() public {
        uint256 leaseId = _createLease();
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Validated));

        bytes memory landlordSig = _signature(landlordKey, leaseId);
        bytes memory tenantSig = _signature(tenantKey, leaseId);

        vm.prank(oracle);
        d.leaseManager.sign(leaseId, landlordSig);
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Validated));

        vm.prank(oracle);
        d.leaseManager.sign(leaseId, tenantSig);
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Signed));

        vm.prank(oracle);
        d.leaseManager.activate(leaseId);
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Active));
    }

    // ---------------------------------------------------------------- mora y multas

    function test_PagoTardioAcumulaMultaQueSeDescuentaDelDeposito() public {
        uint256 leaseId = _activeLease();
        uint128 fee = RENT * LATE_FEE_BPS / 10_000;

        _pay(leaseId, 0, _dueAt(0) + (GRACE_DAYS + 1) * 1 days);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);

        assertEq(d.guaranteeToken.balanceOf(landlord), fee);
        assertEq(d.guaranteeToken.balanceOf(tenant), DEPOSIT - fee);
    }

    function test_PagoDentroDeGraciaNoGeneraMulta() public {
        uint256 leaseId = _activeLease();
        _pay(leaseId, 0, _dueAt(0) + GRACE_DAYS * 1 days);
        assertEq(d.leaseManager.getLease(leaseId).debt, 0);
    }

    function test_MoraSoloTrasPlazoDeGraciaYPagoLaLevanta() public {
        uint256 leaseId = _activeLease();
        uint64 due = _dueAt(0);

        vm.warp(due + GRACE_DAYS * 1 days);
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.GracePeriodNotOver.selector, leaseId));
        d.leaseManager.markDelinquent(leaseId, due);

        vm.warp(due + GRACE_DAYS * 1 days + 1);
        vm.prank(oracle);
        d.leaseManager.markDelinquent(leaseId, due);
        assertEq(uint8(d.leaseManager.getLease(leaseId).status), uint8(LeaseManager.Status.Delinquent));

        vm.prank(oracle);
        d.leaseManager.recordPayment(leaseId, due, uint64(block.timestamp));
        LeaseManager.Lease memory lease = d.leaseManager.getLease(leaseId);
        assertEq(uint8(lease.status), uint8(LeaseManager.Status.Active));
        assertEq(lease.debt, RENT * LATE_FEE_BPS / 10_000);
    }

    function test_DeudaMayorAlDepositoSoloConsumeElDeposito() public {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.deposit = 50_00;
        t.lateFeeBps = 2_000; // multa de 90,00 por período
        vm.prank(oracle);
        uint256 leaseId = d.leaseManager.createLease(t, _schedule(), uids);
        _signBoth(leaseId);

        vm.prank(oracle);
        d.leaseManager.activate(leaseId);
        // Pago tardío del período 0 antes de que venza el 1: la única deuda es la multa.
        _pay(leaseId, 0, _dueAt(1) - 1 days);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.Breach);

        assertEq(d.guaranteeToken.balanceOf(landlord), 50_00);
        assertEq(d.guaranteeToken.balanceOf(tenant), 0);
        assertEq(d.leaseManager.getLease(leaseId).debt, 90_00 - 50_00, "queda deuda pendiente off-chain");
    }

    function test_SettleDebtReduceLaDeuda() public {
        uint256 leaseId = _activeLease();
        uint128 fee = RENT * LATE_FEE_BPS / 10_000;
        _pay(leaseId, 0, _dueAt(0) + 30 days);
        vm.startPrank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.DebtExceeded.selector, leaseId, fee));
        d.leaseManager.settleDebt(leaseId, fee + 1);
        d.leaseManager.settleDebt(leaseId, fee);
        vm.stopPrank();
        assertEq(d.leaseManager.getLease(leaseId).debt, 0);
    }

    function test_NoAceptaPagosDespuesDelUltimoPeriodo() public {
        uint256 leaseId = _activeLease();
        for (uint32 p; p < PERIODS; ++p) {
            _pay(leaseId, p, _dueAt(p));
        }
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.NoPendingPeriods.selector, leaseId));
        d.leaseManager.recordPayment(leaseId, _dueAt(PERIODS), _dueAt(PERIODS - 1));
    }

    // ---------------------------------------------------------------- canon impago (H-01, ADR 0026)

    /// @notice Escenario de la auditoría: canon de 450, depósito de 900 y tres meses sin pagar.
    function test_CanonImpagoSeCobraDelDepositoAlTerminarPorIncumplimiento() public {
        uint256 leaseId = _activeLease();
        vm.warp(_dueAt(2) + (GRACE_DAYS + 1) * 1 days);
        vm.startPrank(oracle);
        d.leaseManager.markDelinquent(leaseId, _dueAt(0));

        vm.expectEmit(address(d.leaseManager));
        emit LeaseManager.UnpaidRentCharged(leaseId, 3, 3 * RENT);
        vm.expectEmit(address(d.leaseManager));
        emit LeaseManager.LeaseTerminated(leaseId, LeaseManager.TerminationReason.Breach, DEPOSIT, 0);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.Breach);
        vm.stopPrank();

        assertEq(d.guaranteeToken.balanceOf(landlord), DEPOSIT);
        assertEq(d.guaranteeToken.balanceOf(tenant), 0);
        assertEq(
            d.leaseManager.getLease(leaseId).debt, 3 * RENT - DEPOSIT, "el saldo se cobra fuera de la cadena"
        );
    }

    function test_CanonImpagoYMultaSeSumanAntesDeDevolverElDeposito() public {
        uint256 leaseId = _activeLease();
        uint128 fee = RENT * LATE_FEE_BPS / 10_000;
        _pay(leaseId, 0, _dueAt(0) + 20 days); // tardío: multa
        vm.warp(_dueAt(1) + 1 days); // el período 1 venció y no se pagó

        (uint32 overdue, uint128 unpaidRent, uint128 debt) = d.leaseManager.outstanding(leaseId);
        assertEq(overdue, 1);
        assertEq(unpaidRent, RENT);
        assertEq(debt, fee);

        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        assertEq(d.guaranteeToken.balanceOf(landlord), RENT + fee);
        assertEq(d.guaranteeToken.balanceOf(tenant), DEPOSIT - RENT - fee);
        assertEq(d.leaseManager.getLease(leaseId).debt, 0);
    }

    function test_PeriodoQueAunNoVenceNoSeCobra() public {
        uint256 leaseId = _activeLease();
        _pay(leaseId, 0, _dueAt(0));
        vm.warp(_dueAt(1) - 1);

        (uint32 overdue,,) = d.leaseManager.outstanding(leaseId);
        assertEq(overdue, 0);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        assertEq(d.guaranteeToken.balanceOf(tenant), DEPOSIT);
    }

    function test_ElVencimientoDelDiaYaSeDebe() public {
        uint256 leaseId = _activeLease();
        _pay(leaseId, 0, _dueAt(0));
        vm.warp(_dueAt(1));
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        assertEq(d.guaranteeToken.balanceOf(landlord), RENT);
    }

    function test_OutstandingDeArriendoTerminadoSoloMuestraLaDeuda() public {
        uint256 leaseId = _activeLease();
        vm.warp(_dueAt(PERIODS - 1) + 1 days);
        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.Breach);

        (uint32 overdue, uint128 unpaidRent, uint128 debt) = d.leaseManager.outstanding(leaseId);
        assertEq(overdue, 0, "el canon ya se imputo a la deuda");
        assertEq(unpaidRent, 0);
        assertEq(debt, PERIODS * RENT - DEPOSIT);
    }

    // ---------------------------------------------------------------- calendario on-chain (H-04, ADR 0026)

    function test_GuardaElCalendario() public {
        uint256 leaseId = _createLease();
        uint64[] memory schedule = d.leaseManager.getSchedule(leaseId);
        assertEq(schedule.length, PERIODS);
        for (uint32 p; p < PERIODS; ++p) {
            assertEq(schedule[p], _dueAt(p));
        }
    }

    function test_RechazaCalendarioInvalido() public {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();

        uint64[] memory corto = new uint64[](PERIODS - 1);
        for (uint32 p; p < PERIODS - 1; ++p) {
            corto[p] = _dueAt(p);
        }
        _expectInvalidSchedule(t, corto, uids);

        uint64[] memory desordenado = _schedule();
        desordenado[3] = desordenado[2];
        _expectInvalidSchedule(t, desordenado, uids);

        uint64[] memory antesDelInicio = _schedule();
        antesDelInicio[0] = startsAt - 1;
        _expectInvalidSchedule(t, antesDelInicio, uids);

        uint64[] memory despuesDelFin = _schedule();
        despuesDelFin[PERIODS - 1] = t.endsAt + 1;
        _expectInvalidSchedule(t, despuesDelFin, uids);
    }

    function test_RechazaTerminosConDemasiadosPeriodos() public {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.periods = d.leaseManager.MAX_PERIODS() + 1;
        vm.prank(oracle);
        vm.expectRevert(LeaseManager.InvalidTerms.selector);
        d.leaseManager.createLease(t, new uint64[](t.periods), uids);
    }

    function test_PagoConVencimientoDistintoAlCalendarioRevierte() public {
        uint256 leaseId = _activeLease();
        vm.warp(_dueAt(0) + 40 days);
        vm.startPrank(oracle);
        // Un vencimiento corrido evitaría la multa de un pago con 40 días de atraso.
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.DueDateMismatch.selector, leaseId, _dueAt(0)));
        d.leaseManager.recordPayment(leaseId, _dueAt(0) + 40 days, _dueAt(0) + 40 days);

        vm.expectRevert(abi.encodeWithSelector(LeaseManager.DueDateMismatch.selector, leaseId, _dueAt(0)));
        d.leaseManager.markDelinquent(leaseId, _dueAt(1));
        vm.stopPrank();
    }

    function test_PagoConFechaFuturaRevierte() public {
        uint256 leaseId = _activeLease();
        uint64 paidAt = uint64(block.timestamp) + 1;
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.PaymentInFuture.selector, leaseId, paidAt));
        d.leaseManager.recordPayment(leaseId, _dueAt(0), paidAt);
    }

    function test_LaFirmaCubreElCalendario() public {
        bytes32[] memory uids = _bothPartyAttestations();
        uint64[] memory otro = _schedule();
        otro[PERIODS - 1] = otro[PERIODS - 1] + 1 days;
        vm.prank(oracle);
        uint256 leaseId = d.leaseManager.createLease(_terms(), otro, uids);

        bytes32 esperado = keccak256(
            bytes.concat(
                abi.encode(
                    d.leaseManager.LEASE_TYPEHASH(),
                    leaseId,
                    landlord,
                    tenant,
                    RENT,
                    DEPOSIT,
                    startsAt,
                    startsAt + 365 days
                ),
                abi.encode(PERIODS, GRACE_DAYS, LATE_FEE_BPS, uint32(1), keccak256(abi.encodePacked(otro)))
            )
        );
        (, string memory name, string memory version, uint256 chainId, address verifying,,) =
            d.leaseManager.eip712Domain();
        bytes32 dominio = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifying
            )
        );
        assertEq(
            d.leaseManager.signingDigest(leaseId), keccak256(abi.encodePacked("\x19\x01", dominio, esperado))
        );
        assertEq(
            d.leaseManager.LEASE_TYPEHASH(),
            keccak256(
                "LeaseSignature(uint256 leaseId,address landlord,address tenant,uint128 rent,uint128 deposit,"
                "uint64 startsAt,uint64 endsAt,uint32 periods,uint16 graceDays,uint16 lateFeeBps,"
                "uint32 policyVersion,uint64[] schedule)"
            )
        );
    }

    function _expectInvalidSchedule(
        LeaseManager.Terms memory t,
        uint64[] memory schedule,
        bytes32[] memory uids
    ) private {
        vm.prank(oracle);
        vm.expectRevert(LeaseManager.InvalidSchedule.selector);
        d.leaseManager.createLease(t, schedule, uids);
    }

    // ---------------------------------------------------------------- terminación

    function test_FinDePlazoAntesDeTiempoRevierte() public {
        uint256 leaseId = _activeLease();
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.TermNotOver.selector, leaseId));
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.EndOfTerm);
    }

    function test_NoSePuedeTerminarDosVeces() public {
        uint256 leaseId = _activeLease();
        vm.startPrank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        vm.expectRevert(
            abi.encodeWithSelector(
                LeaseManager.InvalidStatus.selector, leaseId, LeaseManager.Status.Terminated
            )
        );
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- atestaciones

    function test_RechazaAtestacionRevocada() public {
        bytes32[] memory uids = _bothPartyAttestations();
        _revoke(uids[1]);
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.InvalidAttestation.selector, uids[1]));
        d.leaseManager.createLease(_terms(), _schedule(), uids);
    }

    function test_RechazaSiFaltaAtestacionDeUnaParte() public {
        bytes32[] memory uids = new bytes32[](1);
        uids[0] = _attest(landlord, keccak256("certificado-propiedad"));
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.MissingPartyAttestation.selector, tenant));
        d.leaseManager.createLease(_terms(), _schedule(), uids);
    }

    function test_RechazaAtestacionDeUnTercero() public {
        bytes32[] memory uids = _bothPartyAttestations();
        bytes32[] memory conTercero = new bytes32[](3);
        conTercero[0] = uids[0];
        conTercero[1] = uids[1];
        conTercero[2] = _attest(makeAddr("tercero"), keccak256("otro"));
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.InvalidAttestation.selector, conTercero[2]));
        d.leaseManager.createLease(_terms(), _schedule(), conTercero);
    }

    function test_RechazaAtestacionDeOtroEsquema() public {
        bytes32 otroEsquema = d.schemaRegistry.register("string nota", d.resolver, true);
        vm.prank(oracle);
        bytes32 uid = d.eas
            .attest(
                AttestationRequest({
                    schema: otroEsquema,
                    data: AttestationRequestData({
                        recipient: tenant,
                        expirationTime: 0,
                        revocable: true,
                        refUID: bytes32(0),
                        data: abi.encode("hola"),
                        value: 0
                    })
                })
            );
        bytes32[] memory uids = _bothPartyAttestations();
        uids[1] = uid;
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.InvalidAttestation.selector, uid));
        d.leaseManager.createLease(_terms(), _schedule(), uids);
    }

    function test_ResolverRechazaAtestadorQueNoEsOraculo() public {
        vm.prank(makeAddr("intruso"));
        vm.expectRevert();
        d.eas
            .attest(
                AttestationRequest({
                    schema: d.documentSchema,
                    data: AttestationRequestData({
                        recipient: tenant,
                        expirationTime: 0,
                        revocable: true,
                        refUID: bytes32(0),
                        data: abi.encode(bytes32(0), uint8(1), uint16(10_000), bytes32("falso")),
                        value: 0
                    })
                })
            );
    }

    function test_ResolverRechazaOraculoConRetardoDeEjecucion() public {
        address diferido = makeAddr("oraculoDiferido");
        vm.prank(admin);
        d.manager.grantRole(Roles.ORACLE, diferido, 1 days);
        vm.prank(diferido);
        vm.expectRevert();
        d.eas
            .attest(
                AttestationRequest({
                    schema: d.documentSchema,
                    data: AttestationRequestData({
                        recipient: tenant,
                        expirationTime: 0,
                        revocable: true,
                        refUID: bytes32(0),
                        data: abi.encode(bytes32(0), uint8(1), uint16(10_000), bytes32("diferido")),
                        value: 0
                    })
                })
            );
    }

    // ---------------------------------------------------------------- términos y firmas

    function test_RechazaTerminosInvalidos() public {
        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.lateFeeBps = 2_001;
        vm.prank(oracle);
        vm.expectRevert(LeaseManager.InvalidTerms.selector);
        d.leaseManager.createLease(t, _schedule(), uids);

        t = _terms();
        t.tenant = landlord;
        vm.prank(oracle);
        vm.expectRevert(LeaseManager.InvalidTerms.selector);
        d.leaseManager.createLease(t, _schedule(), uids);
    }

    function test_FirmaDeTerceroRevierte() public {
        uint256 leaseId = _createLease();
        (address stranger, uint256 strangerKey) = makeAddrAndKey("extrano");
        bytes memory sig = _signature(strangerKey, leaseId);
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.InvalidSigner.selector, stranger));
        d.leaseManager.sign(leaseId, sig);
    }

    function test_FirmaDuplicadaRevierte() public {
        uint256 leaseId = _createLease();
        bytes memory sig = _signature(landlordKey, leaseId);
        vm.startPrank(oracle);
        d.leaseManager.sign(leaseId, sig);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.AlreadySigned.selector, landlord));
        d.leaseManager.sign(leaseId, sig);
        vm.stopPrank();
    }

    function test_FirmaDeOtroArriendoNoSirve() public {
        uint256 leaseA = _createLease();
        uint256 leaseB = _createLease();
        bytes memory sigForA = _signature(landlordKey, leaseA);
        vm.prank(oracle);
        vm.expectRevert(); // recupera una dirección distinta del arrendador
        d.leaseManager.sign(leaseB, sigForA);
    }

    function test_NoSeActivaSinAmbasFirmas() public {
        uint256 leaseId = _createLease();
        vm.prank(oracle);
        vm.expectRevert(
            abi.encodeWithSelector(
                LeaseManager.InvalidStatus.selector, leaseId, LeaseManager.Status.Validated
            )
        );
        d.leaseManager.activate(leaseId);
    }

    // ---------------------------------------------------------------- permisos y token

    function test_SoloElOraculoOperaArriendos() public {
        bytes32[] memory uids = _bothPartyAttestations();
        address intruso = makeAddr("intruso");
        LeaseManager.Terms memory terms = _terms();
        uint64[] memory schedule = _schedule();
        vm.prank(intruso);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, intruso));
        d.leaseManager.createLease(terms, schedule, uids);
    }

    function test_SoloLeaseManagerEmiteTokenDeGarantia() public {
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, oracle));
        d.guaranteeToken.mint(oracle, 1);
    }

    function test_TokenDeArriendoEsIntransferible() public {
        uint256 leaseId = _activeLease();
        vm.prank(landlord);
        vm.expectRevert(LeaseManager.Soulbound.selector);
        d.leaseManager.transferFrom(landlord, tenant, leaseId);
    }

    function test_SoportaInterfacesErc721YErc5192() public view {
        assertTrue(d.leaseManager.supportsInterface(type(IERC5192).interfaceId));
        assertTrue(d.leaseManager.supportsInterface(type(IERC721).interfaceId));
    }

    function test_SoloElAdminActualiza() public {
        LeaseManager nueva = new LeaseManager();
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, oracle));
        d.leaseManager.upgradeToAndCall(address(nueva), "");

        uint256 leaseId = _activeLease();
        vm.prank(admin);
        d.leaseManager.upgradeToAndCall(address(nueva), "");
        assertEq(d.leaseManager.ownerOf(leaseId), landlord, "el estado sobrevive a la actualizacion");
    }

    function test_ElDesplegadorRenunciaAlRolDeAdmin() public view {
        (bool deployerIsAdmin,) = d.manager.hasRole(d.manager.ADMIN_ROLE(), address(this));
        (bool adminIsAdmin,) = d.manager.hasRole(d.manager.ADMIN_ROLE(), admin);
        assertFalse(deployerIsAdmin);
        assertTrue(adminIsAdmin);
    }

    function test_ConfiguracionDelDespliegue() public view {
        assertEq(d.guaranteeToken.decimals(), 2);
        assertTrue(d.leaseManager.paymentsEnabled());
        assertEq(d.leaseManager.documentSchema(), d.documentSchema);
        assertEq(address(d.schemaRegistry.getSchema(d.documentSchema).resolver), address(d.resolver));
    }

    function test_LockedDeArriendoInexistenteRevierte() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 99));
        d.leaseManager.locked(99);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_LiquidacionConservaElDeposito(
        uint128 rent,
        uint128 deposit,
        uint16 feeBps,
        uint8 latePayments,
        uint16 extraDays
    ) public {
        rent = uint128(bound(rent, 1, 1_000_000_00));
        deposit = uint128(bound(deposit, 0, 5_000_000_00));
        feeBps = uint16(bound(feeBps, 0, 2_000));
        latePayments = uint8(bound(latePayments, 0, PERIODS));
        extraDays = uint16(bound(extraDays, 0, 400));

        bytes32[] memory uids = _bothPartyAttestations();
        LeaseManager.Terms memory t = _terms();
        t.rent = rent;
        t.deposit = deposit;
        t.lateFeeBps = feeBps;

        vm.prank(oracle);
        uint256 leaseId = d.leaseManager.createLease(t, _schedule(), uids);
        _signBoth(leaseId);
        vm.prank(oracle);
        d.leaseManager.activate(leaseId);

        for (uint32 p; p < latePayments; ++p) {
            _pay(leaseId, p, _dueAt(p) + 90 days);
        }
        vm.warp(block.timestamp + uint256(extraDays) * 1 days);

        // Expectativa calculada aparte del contrato: canon de los períodos vencidos e impagos más las multas.
        uint256 overdue;
        for (uint32 p = latePayments; p < PERIODS; ++p) {
            if (_dueAt(p) <= block.timestamp) ++overdue;
        }
        uint256 fees = uint256(latePayments) * (uint256(rent) * feeBps / 10_000);
        uint256 owed = overdue * rent + fees;

        vm.prank(oracle);
        d.leaseManager.terminate(leaseId, LeaseManager.TerminationReason.MutualAgreement);

        uint256 toLandlord = d.guaranteeToken.balanceOf(landlord);
        assertEq(toLandlord + d.guaranteeToken.balanceOf(tenant), deposit);
        assertEq(toLandlord, owed < deposit ? owed : deposit);
        assertEq(d.leaseManager.getLease(leaseId).debt, owed - toLandlord);
    }

    function testFuzz_FirmaConClaveAjenaSiempreRevierte(uint256 key) public {
        key = bound(key, 1, 115792089237316195423570985008687907852837564279074904382605163141518161494336);
        vm.assume(key != landlordKey && key != tenantKey);
        uint256 leaseId = _createLease();
        bytes memory sig = _signature(key, leaseId);
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(LeaseManager.InvalidSigner.selector, vm.addr(key)));
        d.leaseManager.sign(leaseId, sig);
    }

    function test_FirmaMalformadaRevierte() public {
        uint256 leaseId = _createLease();
        vm.prank(oracle);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 3));
        d.leaseManager.sign(leaseId, hex"010203");
    }
}
