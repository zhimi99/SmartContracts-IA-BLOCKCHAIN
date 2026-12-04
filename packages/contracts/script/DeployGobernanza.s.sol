// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {SchemaRegistry} from "@ethereum-attestation-service/eas-contracts/contracts/SchemaRegistry.sol";
import {ISchemaRegistry} from "@ethereum-attestation-service/eas-contracts/contracts/ISchemaRegistry.sol";
import {EAS} from "@ethereum-attestation-service/eas-contracts/contracts/EAS.sol";
import {
    ISchemaResolver
} from "@ethereum-attestation-service/eas-contracts/contracts/resolver/ISchemaResolver.sol";
import {GuaranteeToken} from "../src/GuaranteeToken.sol";
import {LeaseManager} from "../src/LeaseManager.sol";
import {OracleAttesterResolver} from "../src/OracleAttesterResolver.sol";
import {Roles} from "../src/Roles.sol";

/// @title Despliegue del módulo de gobernanza
/// @notice Despliega AccessManager, EAS con el esquema DocumentoValidado y el LeaseManager detrás de un proxy
///         UUPS, y configura los permisos de la matriz de gobernanza.
///
///         Por defecto la cadena es solo un registro de documentos validados y contratos aprobados (ADR 0030):
///         no se despliega el token de garantía y el oráculo solo puede crear, firmar, activar y terminar
///         arriendos. Con `PAGOS_HABILITADOS=true` se despliega además el módulo de pagos: el token de garantía,
///         el rol GUARANTEE_MINTER y los permisos del oráculo para pagos, mora y multas.
/// @dev    Uso: BEMANI_ADMIN=0x... ORACLE_ADDRESS=0x... [PAGOS_HABILITADOS=true] forge script \
///         script/DeployGobernanza.s.sol --rpc-url $BESU_RPC_URL --broadcast --private-key $DEPLOYER_KEY
contract DeployGobernanza is Script {
    string public constant DOCUMENT_SCHEMA =
        "bytes32 docHash,uint8 docType,uint16 score,bytes32 modelVersion";

    struct Deployment {
        AccessManager manager;
        SchemaRegistry schemaRegistry;
        EAS eas;
        OracleAttesterResolver resolver;
        bytes32 documentSchema;
        /// @dev `address(0)` sin el módulo de pagos.
        GuaranteeToken guaranteeToken;
        LeaseManager leaseManager;
        bool paymentsEnabled;
    }

    function run() external returns (Deployment memory d) {
        address admin = vm.envAddress("BEMANI_ADMIN");
        address oracle = vm.envAddress("ORACLE_ADDRESS");
        bool paymentsEnabled = vm.envOr("PAGOS_HABILITADOS", false);
        (, address deployer,) = vm.readCallers();

        vm.startBroadcast();
        d = deploy(deployer, admin, oracle, paymentsEnabled);
        vm.stopBroadcast();

        _writeDeployment(d);
    }

    /// @param deployer Cuenta que envía las transacciones; administra temporalmente el AccessManager
    ///        y renuncia a ese rol al final si no es el administrador BEMANI.
    /// @param paymentsEnabled Despliega el módulo de pagos (ADR 0030); sin él la cadena es solo un registro.
    function deploy(address deployer, address admin, address oracle, bool paymentsEnabled)
        public
        returns (Deployment memory d)
    {
        d.manager = new AccessManager(deployer);
        d.schemaRegistry = new SchemaRegistry();
        d.eas = new EAS(ISchemaRegistry(address(d.schemaRegistry)));
        d.resolver = new OracleAttesterResolver(d.eas, d.manager);
        d.documentSchema =
            d.schemaRegistry.register(DOCUMENT_SCHEMA, ISchemaResolver(address(d.resolver)), true);
        d.paymentsEnabled = paymentsEnabled;
        if (paymentsEnabled) d.guaranteeToken = new GuaranteeToken(address(d.manager));

        LeaseManager implementation = new LeaseManager();
        bytes memory init = abi.encodeCall(
            LeaseManager.initialize, (address(d.manager), d.eas, d.documentSchema, d.guaranteeToken)
        );
        d.leaseManager = LeaseManager(address(new ERC1967Proxy(address(implementation), init)));

        _configureRoles(d, oracle);
        _handOverAdmin(d.manager, deployer, admin);
    }

    function _configureRoles(Deployment memory d, address oracle) private {
        d.manager.labelRole(Roles.ORACLE, "ORACLE");
        d.manager.grantRole(Roles.ORACLE, oracle, 0);

        bytes4[] memory registrySelectors = new bytes4[](4);
        registrySelectors[0] = LeaseManager.createLease.selector;
        registrySelectors[1] = LeaseManager.sign.selector;
        registrySelectors[2] = LeaseManager.activate.selector;
        registrySelectors[3] = LeaseManager.terminate.selector;
        d.manager.setTargetFunctionRole(address(d.leaseManager), registrySelectors, Roles.ORACLE);
        // upgradeToAndCall queda con el rol por defecto ADMIN_ROLE (Administrador BEMANI).

        if (!d.paymentsEnabled) return;
        // Módulo de pagos (ADR 0030): sin él, el oráculo ni siquiera tiene permiso para estas funciones.
        d.manager.labelRole(Roles.GUARANTEE_MINTER, "GUARANTEE_MINTER");
        d.manager.grantRole(Roles.GUARANTEE_MINTER, address(d.leaseManager), 0);

        bytes4[] memory mintSelectors = new bytes4[](1);
        mintSelectors[0] = GuaranteeToken.mint.selector;
        d.manager.setTargetFunctionRole(address(d.guaranteeToken), mintSelectors, Roles.GUARANTEE_MINTER);

        bytes4[] memory paymentSelectors = new bytes4[](3);
        paymentSelectors[0] = LeaseManager.recordPayment.selector;
        paymentSelectors[1] = LeaseManager.markDelinquent.selector;
        paymentSelectors[2] = LeaseManager.settleDebt.selector;
        d.manager.setTargetFunctionRole(address(d.leaseManager), paymentSelectors, Roles.ORACLE);
    }

    function _handOverAdmin(AccessManager manager, address deployer, address admin) private {
        if (admin == deployer) return;
        manager.grantRole(manager.ADMIN_ROLE(), admin, 0);
        manager.renounceRole(manager.ADMIN_ROLE(), deployer);
    }

    function _writeDeployment(Deployment memory d) private {
        string memory key = "deployment";
        vm.serializeAddress(key, "accessManager", address(d.manager));
        vm.serializeAddress(key, "schemaRegistry", address(d.schemaRegistry));
        vm.serializeAddress(key, "eas", address(d.eas));
        vm.serializeAddress(key, "resolver", address(d.resolver));
        vm.serializeBytes32(key, "documentSchema", d.documentSchema);
        vm.serializeAddress(key, "guaranteeToken", address(d.guaranteeToken));
        vm.serializeBool(key, "paymentsEnabled", d.paymentsEnabled);
        string memory json = vm.serializeAddress(key, "leaseManager", address(d.leaseManager));
        vm.writeJson(json, string.concat("./deployments/", vm.toString(block.chainid), ".json"));
    }
}
