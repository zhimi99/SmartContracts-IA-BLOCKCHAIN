// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AccessManaged} from "@openzeppelin/contracts/access/manager/AccessManaged.sol";

/// @title Token de garantía simulado
/// @notice Representa en la red permisionada los depósitos en garantía registrados fuera de la cadena.
///         No es dinero: cada unidad equivale a un centavo de dólar (2 decimales) recibido por BEMANI.
contract GuaranteeToken is ERC20, AccessManaged {
    constructor(address authority) ERC20("Garantia BEMANI", "GBEM") AccessManaged(authority) {}

    function decimals() public pure override returns (uint8) {
        return 2;
    }

    /// @notice Emite unidades de garantía. Restringido al rol GUARANTEE_MINTER.
    function mint(address to, uint256 amount) external restricted {
        _mint(to, amount);
    }
}
