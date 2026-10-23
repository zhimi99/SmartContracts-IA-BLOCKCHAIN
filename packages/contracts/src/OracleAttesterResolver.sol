// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {IEAS, Attestation} from "@ethereum-attestation-service/eas-contracts/contracts/IEAS.sol";
import {
    SchemaResolver
} from "@ethereum-attestation-service/eas-contracts/contracts/resolver/SchemaResolver.sol";
import {IAccessManager} from "@openzeppelin/contracts/access/manager/IAccessManager.sol";
import {Roles} from "./Roles.sol";

/// @title Resolver del esquema DocumentoValidado
/// @notice Solo cuentas con el rol ORACLE del AccessManager pueden emitir o revocar atestaciones
///         de documentos validados por el motor IA (ADR 0007 y 0008).
contract OracleAttesterResolver is SchemaResolver {
    IAccessManager public immutable ACCESS_MANAGER;

    constructor(IEAS eas, IAccessManager manager) SchemaResolver(eas) {
        ACCESS_MANAGER = manager;
    }

    function onAttest(Attestation calldata attestation, uint256) internal view override returns (bool) {
        return _isOracle(attestation.attester);
    }

    function onRevoke(Attestation calldata attestation, uint256) internal view override returns (bool) {
        return _isOracle(attestation.attester);
    }

    function _isOracle(address account) private view returns (bool isMember) {
        (isMember,) = ACCESS_MANAGER.hasRole(Roles.ORACLE, account);
    }
}
