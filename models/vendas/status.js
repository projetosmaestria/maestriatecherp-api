const Sequelize = require('sequelize');
const database = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');

// cad_status é compartilhada por vários módulos do SAX (vendas, O.S., projetos, financeiro, CRM, pedagógico).
// Os campos "True"/"False" são texto (varchar 5); os de uso mais novos são ENUM('S','N').
const textoBooleano = (field) => ({ type: Sequelize.STRING(5), allowNull: true, defaultValue: 'False', field });
const simNao = (field) => ({ type: Sequelize.ENUM('S', 'N'), allowNull: true, defaultValue: 'N', field });

const Status = database.define('cad_status', {
    codigo: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
        field: 'CODIGO',
        get: function () {
            var codigo = this.getDataValue('codigo');
            return helper.verificarCodificarPk(codigo);
        }
    },
    descricao: {
        type: Sequelize.STRING,
        allowNull: false,
        field: 'DESCRICAO'
    },
    // Cor no formato TColor do Delphi (inteiro BGR: 0x00BBGGRR)
    cor: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'COR',
    },
    situacao: {
        type: Sequelize.STRING,
        allowNull: true,
        default: 'True',
        field: 'SITUACAO'
    },
    ordem: {
        type: Sequelize.INTEGER,
        field: 'ORDEM'
    },
    data_cadastro: { type: Sequelize.DATEONLY, field: 'DATA_CADASTRO' },
    data_alteracao: { type: Sequelize.DATEONLY, field: 'DATA_ALTERACAO' },

    // Onde o status aparece no SAX Web
    exibir_em_orcamentos: simNao('EXIBIR_EM_ORCAMENTOS'),
    exibir_em_pedidos: simNao('EXIBIR_EM_PEDIDOS'),
    aprovar_ordem_servico: simNao('APROVAR_ORDEM_SERVICO'),
    site: simNao('SITE'),
    visivel_cliente_online: simNao('VISIVEL_CLIENTE_ONLINE'),

    // Outros módulos
    status_projeto: textoBooleano('STATUS_PROJETO'),
    mostrar_financeiro: textoBooleano('MOSTRAR_FINANCEIRO'),
    mostrar_fase: textoBooleano('MOSTRAR_FASE'),
    mostrar_lead: textoBooleano('mostrar_lead'),
    encerra_estrategia: textoBooleano('ENCERRA_ESTRATEGIA'),
    mostrar_historico_obs: textoBooleano('MOSTRAR_HISTORICO_OBS'),
    // Aba PPCP do cadastro de status do desktop: motivo oferecido ao pausar uma operação de produção
    mostrar_motivo_pausa: textoBooleano('MOSTRAR_MOTIVO_PAUSA'),

    // Pedagógico (aba Pedagógico do cadastro de status do desktop, mais "Utilizar em movimentações de contratos")
    mostrar_contrato: textoBooleano('MOSTRAR_CONTRATO'),
    mostrar_turma: textoBooleano('MOSTRAR_TURMA'),
    nao_exibir_turma_consulta: textoBooleano('NAO_EXIBIR_TURMA_CONSULTA'),
    contar_aluno_turma: textoBooleano('CONTAR_ALUNO_TURMA'),
    mostrar_pauta: textoBooleano('MOSTRAR_PAUTA'),
    frequencia_aluno_turma: textoBooleano('FREQUENCIA_ALUNO_TURMA'),
    mostrar_avaliacao: textoBooleano('MOSTRAR_AVALIACAO'),
    mostrar_curso: textoBooleano('MOSTRAR_CURSO'),
    mostrar_extra_classe: textoBooleano('MOSTRAR_EXTRA_CLASSE'),
})

module.exports = Status;
