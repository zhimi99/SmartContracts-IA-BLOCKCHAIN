// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {
    AccessManagedUpgradeable
} from "@openzeppelin/contracts-upgradeable/access/manager/AccessManagedUpgradeable.sol";
import {ERC721Upgradeable} from "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import {
    EIP712Upgradeable
} from "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IEAS, Attestation} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {GuaranteeToken} from "./GuaranteeToken.sol";
import {IERC5192} from "./interfaces/IERC5192.sol";

/// @title Gestor de contratos de arrendamiento
/// @notice Máquina de estados de cada arriendo: registro inmutable de cada contrato aprobado por las partes.
///         Cada arriendo es un token ERC-721 intransferible (ERC-5192) emitido al arrendador. El calendario
///         de vencimientos queda fijado on-chain al registrar el arriendo y las partes lo firman con los
///         términos (ADR 0026).
///
///         El módulo de pagos es opcional (ADR 0030). Se habilita al inicializar el contrato con un token de
///         garantía: entonces custodia el depósito, registra pagos, mora y multas, y al terminar cobra del
///         depósito el canon vencido e impago. Inicializado sin token (`address(0)`), el contrato es solo un
///         registro: crea, firma, activa y termina arriendos sin mover ningún valor, y las funciones de pagos
///         revierten con `PaymentsDisabled`.
/// @dev    El estado "Borrador" vive solo off-chain: un arriendo nace on-chain como Validado, cuando
///         todos los documentos de ambas partes tienen atestación EAS del oráculo. Ningún dato personal
///         se guarda aquí (ADR 0005): solo direcciones seudónimas, montos y fechas.
contract LeaseManager is
    Initializable,
    ERC721Upgradeable,
    EIP712Upgradeable,
    AccessManagedUpgradeable,
    UUPSUpgradeable,
    IERC5192
{
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Validated,
        Signed,
        Active,
        Delinquent,
        Terminated
    }

    enum TerminationReason {
        EndOfTerm,
        MutualAgreement,
        Breach
    }

    /// @notice Términos económicos del arriendo. Montos en unidades del token de garantía (centavos).
    struct Terms {
        address landlord;
        address tenant;
        uint128 rent;
        uint128 deposit;
        uint64 startsAt;
        uint64 endsAt;
        uint32 periods;
        uint16 graceDays;
        uint16 lateFeeBps;
        uint32 policyVersion;
    }

    struct Lease {
        Terms terms;
        Status status;
        bool landlordSigned;
        bool tenantSigned;
        uint32 paidPeriods;
        uint128 debt;
    }

    /// @custom:storage-location erc7201:smartuz.gobernanza.LeaseManager
    struct LeaseManagerStorage {
        IEAS eas;
        bytes32 documentSchema;
        GuaranteeToken guaranteeToken;
        uint256 nextLeaseId;
        mapping(uint256 leaseId => Lease) leases;
        /// @dev Vencimiento de cada período en segundos Unix (ADR 0026). Al final del struct: compatible
        ///      con una actualización UUPS.
        mapping(uint256 leaseId => uint64[]) schedules;
    }

    // keccak256(abi.encode(uint256(keccak256("smartuz.gobernanza.LeaseManager")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant STORAGE_LOCATION =
        0x607fa743658951a94c0b96b4a148ff382c61320fc474c4638e0be7e0bb204000;

    bytes32 public constant LEASE_TYPEHASH = keccak256(
        "LeaseSignature(uint256 leaseId,address landlord,address tenant,uint128 rent,uint128 deposit,"
        "uint64 startsAt,uint64 endsAt,uint32 periods,uint16 graceDays,uint16 lateFeeBps,uint32 policyVersion,"
        "uint64[] schedule)"
    );

    /// @notice Tope de la multa por mora: 20% del canon.
    uint16 public constant MAX_LATE_FEE_BPS = 2_000;

    /// @notice Tope de períodos por arriendo, el mismo de la API: acota el gas del calendario y de `terminate`.
    uint32 public constant MAX_PERIODS = 600;

    event LeaseCreated(
        uint256 indexed leaseId, address indexed landlord, address indexed tenant, bytes32[] attestations
    );
    event LeaseSigned(uint256 indexed leaseId, address indexed signer);
    event LeaseActivated(uint256 indexed leaseId, uint128 deposit);
    event PaymentRecorded(uint256 indexed leaseId, uint32 indexed period, uint64 paidAt, uint128 lateFee);
    event LeaseDelinquent(uint256 indexed leaseId, uint32 indexed period);
    event DebtSettled(uint256 indexed leaseId, uint128 amount);
    /// @notice Canon de los períodos vencidos e impagos que se imputó a la deuda al terminar (ADR 0026).
    event UnpaidRentCharged(uint256 indexed leaseId, uint32 periods, uint128 amount);
    event LeaseTerminated(
        uint256 indexed leaseId, TerminationReason reason, uint128 toLandlord, uint128 toTenant
    );

    error InvalidTerms();
    error InvalidSchedule();
    error InvalidAttestation(bytes32 uid);
    error MissingPartyAttestation(address party);
    error InvalidStatus(uint256 leaseId, Status current);
    error InvalidSigner(address recovered);
    error AlreadySigned(address signer);
    error NoPendingPeriods(uint256 leaseId);
    error GracePeriodNotOver(uint256 leaseId);
    error TermNotOver(uint256 leaseId);
    error DebtExceeded(uint256 leaseId, uint128 debt);
    error DueDateMismatch(uint256 leaseId, uint64 expected);
    error PaymentInFuture(uint256 leaseId, uint64 paidAt);
    error Soulbound();
    /// @notice El contrato se desplegó como registro, sin módulo de pagos (ADR 0030).
    error PaymentsDisabled();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @param guaranteeToken Token de garantía del módulo de pagos; `address(0)` despliega el contrato como
    ///        registro, sin pagos (ADR 0030). No se puede cambiar después.
    function initialize(address authority, IEAS eas, bytes32 documentSchema_, GuaranteeToken guaranteeToken)
        external
        initializer
    {
        __ERC721_init("Arriendo BEMANI", "ARRB");
        __EIP712_init("LeaseManager", "1");
        __AccessManaged_init(authority);
        LeaseManagerStorage storage $ = _storage();
        $.eas = eas;
        $.documentSchema = documentSchema_;
        $.guaranteeToken = guaranteeToken;
        $.nextLeaseId = 1;
    }

    // ---------------------------------------------------------------- ciclo de vida

    /// @notice Registra un arriendo cuyos documentos ya tienen atestación del oráculo.
    /// @param schedule Vencimiento de cada período en segundos Unix: uno por período, en orden estrictamente
    ///        creciente y dentro de [startsAt, endsAt]. Las partes lo firman con los términos.
    /// @param attestationUids Atestaciones EAS del esquema DocumentoValidado; debe haber al menos una
    ///        por cada parte (recipient = arrendador o arrendatario), vigentes y no revocadas.
    function createLease(Terms calldata terms, uint64[] calldata schedule, bytes32[] calldata attestationUids)
        external
        restricted
        returns (uint256 leaseId)
    {
        _validateTerms(terms);
        _validateSchedule(terms, schedule);
        _verifyAttestations(terms, attestationUids);

        LeaseManagerStorage storage $ = _storage();
        leaseId = $.nextLeaseId++;
        Lease storage lease = $.leases[leaseId];
        lease.terms = terms;
        lease.status = Status.Validated;
        $.schedules[leaseId] = schedule;

        emit LeaseCreated(leaseId, terms.landlord, terms.tenant, attestationUids);
    }

    /// @notice Registra la firma EIP-712 de una parte sobre los términos del arriendo.
    function sign(uint256 leaseId, bytes calldata signature) external restricted {
        Lease storage lease = _requireStatus(leaseId, Status.Validated);
        address signer = ECDSA.recover(signingDigest(leaseId), signature);

        if (signer == lease.terms.landlord) {
            if (lease.landlordSigned) revert AlreadySigned(signer);
            lease.landlordSigned = true;
        } else if (signer == lease.terms.tenant) {
            if (lease.tenantSigned) revert AlreadySigned(signer);
            lease.tenantSigned = true;
        } else {
            revert InvalidSigner(signer);
        }

        emit LeaseSigned(leaseId, signer);
        if (lease.landlordSigned && lease.tenantSigned) lease.status = Status.Signed;
    }

    /// @notice Activa el arriendo y emite su token. Con el módulo de pagos, además registra el depósito
    ///         recibido fuera de la cadena emitiendo su equivalente en token de garantía bajo custodia de este
    ///         contrato; sin él no se custodia nada y el evento informa un depósito de cero.
    function activate(uint256 leaseId) external restricted {
        Lease storage lease = _requireStatus(leaseId, Status.Signed);
        lease.status = Status.Active;

        GuaranteeToken token = _storage().guaranteeToken;
        uint128 custodied = address(token) == address(0) ? 0 : lease.terms.deposit;
        if (custodied > 0) token.mint(address(this), custodied);
        _mint(lease.terms.landlord, leaseId);

        emit Locked(leaseId);
        emit LeaseActivated(leaseId, custodied);
    }

    /// @notice Registra el pago del siguiente período. Si llega fuera del plazo de gracia, la multa
    ///         se acumula como deuda, que se liquida con `settleDebt` o contra el depósito al terminar.
    /// @param dueAt Vencimiento del período; debe coincidir con el calendario fijado on-chain.
    /// @param paidAt Fecha del pago; no puede ser posterior al bloque.
    function recordPayment(uint256 leaseId, uint64 dueAt, uint64 paidAt) external restricted {
        _requirePayments();
        Lease storage lease = _requireActiveOrDelinquent(leaseId);
        if (lease.paidPeriods >= lease.terms.periods) revert NoPendingPeriods(leaseId);
        _requireDueAt(leaseId, lease.paidPeriods, dueAt);
        if (paidAt > block.timestamp) revert PaymentInFuture(leaseId, paidAt);

        uint128 lateFee = paidAt > _graceDeadline(lease, dueAt) ? _lateFee(lease) : 0;
        uint32 period = lease.paidPeriods++;
        lease.debt += lateFee;
        lease.status = Status.Active;

        emit PaymentRecorded(leaseId, period, paidAt, lateFee);
    }

    /// @notice Marca el arriendo en mora cuando el período pendiente superó el plazo de gracia.
    /// @param dueAt Vencimiento del período pendiente; debe coincidir con el calendario fijado on-chain.
    function markDelinquent(uint256 leaseId, uint64 dueAt) external restricted {
        _requirePayments();
        Lease storage lease = _requireStatus(leaseId, Status.Active);
        if (lease.paidPeriods >= lease.terms.periods) revert NoPendingPeriods(leaseId);
        _requireDueAt(leaseId, lease.paidPeriods, dueAt);
        if (block.timestamp <= _graceDeadline(lease, dueAt)) revert GracePeriodNotOver(leaseId);

        lease.status = Status.Delinquent;
        emit LeaseDelinquent(leaseId, lease.paidPeriods);
    }

    /// @notice Registra el pago fuera de la cadena de multas acumuladas.
    function settleDebt(uint256 leaseId, uint128 amount) external restricted {
        _requirePayments();
        Lease storage lease = _requireActiveOrDelinquent(leaseId);
        if (amount > lease.debt) revert DebtExceeded(leaseId, lease.debt);
        lease.debt -= amount;
        emit DebtSettled(leaseId, amount);
    }

    /// @notice Termina el arriendo. Con el módulo de pagos liquida el depósito (ADR 0026): primero imputa a la
    ///         deuda el canon de los períodos vencidos e impagos; el arrendador recibe min(depósito, canon impago
    ///         + multas) y el resto vuelve al arrendatario. Lo que el depósito no cubre queda en `debt` para
    ///         cobrarlo fuera de la cadena. Sin el módulo de pagos solo registra la terminación y su motivo.
    function terminate(uint256 leaseId, TerminationReason reason) external restricted {
        Lease storage lease = _requireActiveOrDelinquent(leaseId);
        if (reason == TerminationReason.EndOfTerm && block.timestamp < lease.terms.endsAt) {
            revert TermNotOver(leaseId);
        }
        if (!paymentsEnabled()) {
            lease.status = Status.Terminated;
            emit LeaseTerminated(leaseId, reason, 0, 0);
            return;
        }

        (uint32 overdue, uint128 unpaidRent) = _unpaidRent(leaseId, lease);
        if (overdue > 0) {
            lease.debt += unpaidRent;
            emit UnpaidRentCharged(leaseId, overdue, unpaidRent);
        }

        uint128 deposit = lease.terms.deposit;
        uint128 toLandlord = lease.debt < deposit ? lease.debt : deposit;
        uint128 toTenant = deposit - toLandlord;
        lease.debt -= toLandlord;
        lease.status = Status.Terminated;

        IERC20 token = IERC20(address(_storage().guaranteeToken));
        if (toLandlord > 0) token.safeTransfer(lease.terms.landlord, toLandlord);
        if (toTenant > 0) token.safeTransfer(lease.terms.tenant, toTenant);

        emit LeaseTerminated(leaseId, reason, toLandlord, toTenant);
    }

    // ---------------------------------------------------------------- consultas

    function getLease(uint256 leaseId) external view returns (Lease memory) {
        return _storage().leases[leaseId];
    }

    /// @notice Si el contrato se desplegó con el módulo de pagos (ADR 0030).
    function paymentsEnabled() public view returns (bool) {
        return address(_storage().guaranteeToken) != address(0);
    }

    /// @notice Calendario de vencimientos del arriendo, en segundos Unix.
    function getSchedule(uint256 leaseId) external view returns (uint64[] memory) {
        return _storage().schedules[leaseId];
    }

    /// @notice Lo que el arrendatario debe hoy: períodos vencidos e impagos, su canon y la deuda registrada
    ///         (multas; tras terminar, el saldo que el depósito no cubrió). En un arriendo vigente es lo que
    ///         `terminate` cobraría del depósito si se ejecutara en este bloque. Sin el módulo de pagos no se
    ///         lleva cuenta de pagos y devuelve ceros.
    function outstanding(uint256 leaseId)
        external
        view
        returns (uint32 overduePeriods, uint128 unpaidRent, uint128 debt)
    {
        Lease storage lease = _storage().leases[leaseId];
        debt = lease.debt;
        if (paymentsEnabled() && (lease.status == Status.Active || lease.status == Status.Delinquent)) {
            (overduePeriods, unpaidRent) = _unpaidRent(leaseId, lease);
        }
    }

    /// @notice Digest EIP-712 que cada parte firma para aceptar los términos y el calendario.
    function signingDigest(uint256 leaseId) public view returns (bytes32) {
        LeaseManagerStorage storage $ = _storage();
        Terms storage t = $.leases[leaseId].terms;
        // EIP-712: un arreglo se codifica como el hash de sus elementos, cada uno en 32 bytes.
        // forge-lint: disable-next-line(asm-keccak256)
        bytes32 scheduleHash = keccak256(abi.encodePacked($.schedules[leaseId]));
        // Todos los campos son estáticos: concatenar dos `abi.encode` da lo mismo que uno solo y evita
        // el límite de pila con trece valores.
        return _hashTypedDataV4(
            keccak256(
                bytes.concat(
                    abi.encode(LEASE_TYPEHASH, leaseId, t.landlord, t.tenant, t.rent, t.deposit, t.startsAt),
                    abi.encode(t.endsAt, t.periods, t.graceDays, t.lateFeeBps, t.policyVersion, scheduleHash)
                )
            )
        );
    }

    function documentSchema() external view returns (bytes32) {
        return _storage().documentSchema;
    }

    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------- internos

    /// @dev Intransferible: solo se permite emitir.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    function _authorizeUpgrade(address) internal override restricted {}

    function _validateTerms(Terms calldata t) private pure {
        if (
            t.landlord == address(0) || t.tenant == address(0) || t.landlord == t.tenant || t.rent == 0
                || t.periods == 0 || t.periods > MAX_PERIODS || t.endsAt <= t.startsAt
                || t.lateFeeBps > MAX_LATE_FEE_BPS || uint256(t.rent) * t.periods > type(uint96).max
        ) revert InvalidTerms();
    }

    /// @dev Las mismas reglas que valida el oráculo antes de enviar la transacción.
    function _validateSchedule(Terms calldata t, uint64[] calldata schedule) private pure {
        if (schedule.length != t.periods) revert InvalidSchedule();
        for (uint256 i; i < schedule.length; ++i) {
            uint64 dueAt = schedule[i];
            if (dueAt < t.startsAt || dueAt > t.endsAt || (i > 0 && dueAt <= schedule[i - 1])) {
                revert InvalidSchedule();
            }
        }
    }

    function _requirePayments() private view {
        if (!paymentsEnabled()) revert PaymentsDisabled();
    }

    function _requireDueAt(uint256 leaseId, uint32 period, uint64 dueAt) private view {
        uint64 expected = _storage().schedules[leaseId][period];
        if (dueAt != expected) revert DueDateMismatch(leaseId, expected);
    }

    /// @dev Períodos impagos cuyo vencimiento ya pasó. El calendario es creciente: se cuenta desde el primer
    ///      período impago hasta el primer vencimiento futuro. `_validateTerms` garantiza que no desborda.
    function _unpaidRent(uint256 leaseId, Lease storage lease)
        private
        view
        returns (uint32 overdue, uint128 amount)
    {
        uint64[] storage schedule = _storage().schedules[leaseId];
        uint32 period = lease.paidPeriods;
        while (period < schedule.length && schedule[period] <= block.timestamp) {
            ++period;
        }
        overdue = period - lease.paidPeriods;
        amount = lease.terms.rent * overdue;
    }

    function _verifyAttestations(Terms calldata t, bytes32[] calldata uids) private view {
        LeaseManagerStorage storage $ = _storage();
        bool landlordCovered = false;
        bool tenantCovered = false;

        for (uint256 i; i < uids.length; ++i) {
            Attestation memory a = $.eas.getAttestation(uids[i]);
            bool valid = a.schema == $.documentSchema && a.revocationTime == 0
                && (a.expirationTime == 0 || a.expirationTime > block.timestamp);
            if (!valid) revert InvalidAttestation(uids[i]);

            if (a.recipient == t.landlord) landlordCovered = true;
            else if (a.recipient == t.tenant) tenantCovered = true;
            else revert InvalidAttestation(uids[i]);
        }

        if (!landlordCovered) revert MissingPartyAttestation(t.landlord);
        if (!tenantCovered) revert MissingPartyAttestation(t.tenant);
    }

    function _requireStatus(uint256 leaseId, Status expected) private view returns (Lease storage lease) {
        lease = _storage().leases[leaseId];
        if (lease.status != expected) revert InvalidStatus(leaseId, lease.status);
    }

    function _requireActiveOrDelinquent(uint256 leaseId) private view returns (Lease storage lease) {
        lease = _storage().leases[leaseId];
        if (lease.status != Status.Active && lease.status != Status.Delinquent) {
            revert InvalidStatus(leaseId, lease.status);
        }
    }

    function _graceDeadline(Lease storage lease, uint64 dueAt) private view returns (uint256) {
        return uint256(dueAt) + uint256(lease.terms.graceDays) * 1 days;
    }

    function _lateFee(Lease storage lease) private view returns (uint128) {
        return uint128((uint256(lease.terms.rent) * lease.terms.lateFeeBps) / 10_000);
    }

    function _storage() private pure returns (LeaseManagerStorage storage $) {
        assembly {
            $.slot := STORAGE_LOCATION
        }
    }
}
