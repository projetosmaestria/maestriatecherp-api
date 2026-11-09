const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');

/*
 * publico.projeto — cadastro de projetos (obras) do SAX desktop (u_cadastroprojeto.pas).
 * Sem chave estrangeira: o desktop grava 0 ou NULL para "sem vínculo" (cliente, centro de custo, responsável).
 * A observação mostrada no desktop (aba "Descrição") fica em OBS_DESCRICAO (blob, texto em latin1/cp1252):
 * fora do escopo padrão para não ir como Buffer nas respostas de outras telas; o cadastro lê com
 * Projeto.unscoped().
 */
const Projeto = database.define('projeto', {
    id_projeto: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'ID_PROJETO',
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    lig_id_cliente: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'LIG_ID_CLIENTE'
    },
    data_inicio_estimado: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_INICIO_ESTIMADO'
    },
    data_fim_estimado: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_FIM_ESTIMADO'
    },
    data_inicio_real: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_INICIO_REAL'
    },
    data_fim_real: {
        type: Sequelize.DATEONLY,
        allowNull: true,
        field: 'DATA_FIM_REAL'
    },
    rece_estimado: {
        type: Sequelize.FLOAT,
        allowNull: true,
        field: 'RECE_ESTIMADO'
    },
    fornecedor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'FORNECEDOR_ID'
    },
    id_centrocusto: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'ID_CENTROCUSTO'
    },
    lig_id_responsavel: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'LIG_ID_RESPONSAVEL'
    },
    lig_id_status: {
        type: Sequelize.INTEGER,
        allowNull: true,
        field: 'LIG_ID_STATUS'
    },
    obs_descricao: {
        type: Sequelize.BLOB,
        allowNull: true,
        field: 'OBS_DESCRICAO'
    },
    ativo: {
        type: Sequelize.ENUM(['S', 'N']),
        allowNull: false,
        defaultValue: 'S',
        field: 'ATIVO'
    },
    data_cadastro: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        field: 'DATA_CADASTRO'
    }
}, {
    defaultScope: { attributes: { exclude: ['obs_descricao'] } },
})

module.exports = Projeto;
