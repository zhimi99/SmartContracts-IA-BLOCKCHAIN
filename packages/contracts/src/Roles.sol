// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

/// @title Roles de gobernanza on-chain
/// @notice Identificadores de rol del AccessManager (OpenZeppelin 5). El rol 0 (ADMIN_ROLE del
///         AccessManager) corresponde al Administrador BEMANI y es el único que puede actualizar contratos.
library Roles {
    /// @notice Microservicio oráculo: único escritor de la red (ADR 0008).
    uint64 internal constant ORACLE = 1;
    /// @notice Contratos autorizados a emitir el token de garantía (LeaseManager).
    uint64 internal constant GUARANTEE_MINTER = 2;
}
