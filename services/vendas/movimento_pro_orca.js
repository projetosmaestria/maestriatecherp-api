const { Op } = require('sequelize');
const database = require('../../databases/sq_principal');
const MovimentoProOrca = require('../../models/vendas/movimento_pro_orca');
const MovimentoProOrcaHist = require('../../models/vendas/movimento_pro_orca_hist');
const PedidoItem = require('../../models/vendas/pedido_item');
const Pedido = require('../../models/vendas/pedido');
const Colaborador = require('../../models/vendas/colaborador');
const ObsOrc = require('../../models/vendas/obs_orc');
const LogStatus = require('../../models/vendas/log_status');
const EmpresaParametros = require('../../models/parametro/empresa_parametros');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');

/**
 * Parâmetro da empresa "Separação com carrinho obrigatória" (empresa_parametros.habilitar_separacao_caixa):
 * S = o operador precisa ler o carrinho; N = separa sem carrinho (nenhum carrinho é vinculado, reservado ou
 * liberado pela separação). Sem linha gravada vale S (padrão da tela de parâmetros).
 */
function separacaoComCarrinho(paramsEmpresa) {
    if (!paramsEmpresa) return true;
    return String(paramsEmpresa.habilitar_separacao_caixa || 'S').trim().toUpperCase() !== 'N';
}
module.exports.separacaoComCarrinho = separacaoComCarrinho;

/** Parâmetros da empresa do pedido (null sem pedido ou sem linha gravada). */
async function parametrosDoPedido(orcamentoId, transaction) {
    const pedido = await Pedido.findOne({ where: { codigo: orcamentoId }, transaction });
    if (!pedido) return null;
    const empresaId = pedido.filial || pedido.filial_id || 1;
    return EmpresaParametros.findOne({ where: { empresa_id: empresaId }, transaction });
}

module.exports.list = async function (params) {
    try {
        if (!params.orcamento_id && !params.orcamento) {
            throw new Error("O parâmetro orcamento_id é obrigatório.");
        }

        const orcamentoId = helper.verificarDecodificarPk(params.orcamento_id || params.orcamento);
        let where = { orcamento_id: orcamentoId };

        if (params.situacao) {
            where.situacao = params.situacao;
        } else if (params.liberado === 'S') {
            where.situacao = 'L';
        } else if (params.liberado === 'N') {
            where.situacao = { [Op.ne]: 'L' };
        }

        if (params.contato_id !== undefined && params.contato_id !== null) {
            const cId = String(params.contato_id).trim();
            if (cId === '' || cId === 'padrao') {
                where.contato_id = { [Op.or]: ['', 'CLIENTE', null] };
            } else {
                where.contato_id = cId;
            }
        }

        const movimentos = await MovimentoProOrca.findAll({
            where: where,
            order: [['sequencia', 'ASC'], ['id', 'ASC']]
        });

        let lista = [];
        for (let i = 0; i < movimentos.length; i++) {
            lista.push(movimentos[i].dataValues);
        }

        return lista;
    } catch (erro) {
        console.error("Erro ao listar movimentos de separação:", erro);
        throw erro;
    }
};

module.exports.salvarSeparacao = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        if (!dados.orcamento_id && !dados.orcamento) {
            throw new Error("Identificador do orçamento não informado.");
        }

        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id || dados.orcamento), 10);
        const separacaoUsuarioId = parseInt(dados.separacao_usuario_id || usuarioId || 0, 10);

        // Não permite separação para orçamento (EA). Apenas pedidos AI e AP podem ser separados
        const pedido = await Pedido.findOne({
            where: { codigo: orcamentoId },
            transaction: t
        });
        if (pedido && (pedido.situacao === 'EA' || (pedido.situacao !== 'AI' && pedido.situacao !== 'AP'))) {
            throw new Error("Não é permitida a separação para orçamento. Apenas pedidos com situação AI ou AP podem ser separados.");
        }

        // Se o endereço selecionado for o principal padrão, grava contato_id vazio ''
        let contatoId = dados.contato_id !== undefined && dados.contato_id !== null ? String(dados.contato_id).trim() : '';
        if (contatoId === 'padrao') {
            contatoId = '';
        }

        const itens = Array.isArray(dados.itens) ? dados.itens : [];
        if (itens.length === 0) {
            throw new Error("Nenhum item informado para a separação.");
        }

        // Verifica se já existem movimentos para este orçamento e este endereço
        let contatoWhere;
        if (contatoId === '') {
            contatoWhere = { [Op.or]: ['', 'CLIENTE', null] };
        } else {
            contatoWhere = contatoId;
        }

        const movsExistentes = await MovimentoProOrca.findAll({
            where: {
                orcamento_id: orcamentoId,
                contato_id: contatoWhere
            },
            transaction: t
        });

        let sequenciaUtilizada;

        if (movsExistentes.length > 0) {
            // Já existe separação para este endereço: atualiza sem criar nova sequência
            sequenciaUtilizada = movsExistentes[0].sequencia;

            for (let item of itens) {
                const proOrcaId = parseInt(helper.verificarDecodificarPk(item.pro_orca_id || item.codigo_item || item.codigo), 10);
                const qtdSeparada = parseFloat(item.qtde_separada !== undefined ? item.qtde_separada : item.qtd_separada) || 0;

                const registroItem = movsExistentes.find(m => parseInt(m.pro_orca_id, 10) === proOrcaId);

                if (registroItem) {
                    await MovimentoProOrca.update({
                        qtde_separada: qtdSeparada,
                        separacao_usuario_id: separacaoUsuarioId,
                        situacao: 'A',
                        data_registro: new Date()
                    }, {
                        where: { id: registroItem.id },
                        transaction: t
                    });
                } else {
                    await MovimentoProOrca.create({
                        pro_orca_id: proOrcaId,
                        orcamento_id: orcamentoId,
                        separacao_usuario_id: separacaoUsuarioId,
                        faturamento_usuario_id: 0,
                        sequencia: sequenciaUtilizada,
                        sequencia_pro_orca: parseInt(item.sequencia_pro_orca || item.sequencia || 0, 10),
                        qtde_separada: qtdSeparada,
                        qtde_separada_efetiva: 0,
                        nota_id: 0,
                        contato_id: contatoId,
                        situacao: 'A',
                        data_registro: new Date()
                    }, { transaction: t });
                }
            }
        } else {
            // Endereço novo: busca a próxima sequência para este orçamento
            const maxSeq = await MovimentoProOrca.max('sequencia', {
                where: { orcamento_id: orcamentoId },
                transaction: t
            });
            sequenciaUtilizada = (parseInt(maxSeq, 10) || 0) + 1;

            for (let item of itens) {
                const proOrcaId = parseInt(helper.verificarDecodificarPk(item.pro_orca_id || item.codigo_item || item.codigo), 10);
                const qtdSeparada = parseFloat(item.qtde_separada !== undefined ? item.qtde_separada : item.qtd_separada) || 0;

                await MovimentoProOrca.create({
                    pro_orca_id: proOrcaId,
                    orcamento_id: orcamentoId,
                    separacao_usuario_id: separacaoUsuarioId,
                    faturamento_usuario_id: 0,
                    sequencia: sequenciaUtilizada,
                    sequencia_pro_orca: parseInt(item.sequencia_pro_orca || item.sequencia || 0, 10),
                    qtde_separada: qtdSeparada,
                    qtde_separada_efetiva: 0,
                    nota_id: 0,
                    contato_id: contatoId,
                    situacao: 'A',
                    data_registro: new Date()
                }, { transaction: t });
            }
        }

        // Atualiza a soma em pro_orca considerando apenas os itens efetivamente liberados (situacao = 'L')
        const itensOrcamento = await database.query('SELECT CODIGO AS codigo FROM pro_orca WHERE ORCAMENTO = ?', {
            replacements: [orcamentoId],
            type: database.QueryTypes.SELECT,
            transaction: t
        });

        for (let pItem of itensOrcamento) {
            const somaSeparada = await MovimentoProOrca.sum('qtde_separada', {
                where: {
                    orcamento_id: orcamentoId,
                    pro_orca_id: pItem.codigo,
                    situacao: 'L'
                },
                transaction: t
            });

            const totalSeparado = parseFloat(somaSeparada) || 0;

            await database.query('UPDATE pro_orca SET QTDE_SEPARADA = ? WHERE CODIGO = ?', {
                replacements: [totalSeparado, pItem.codigo],
                transaction: t
            });
        }

        // Grava no histórico a realização da separação inicial
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequenciaUtilizada,
            usuario_id: separacaoUsuarioId,
            acao: 'CRIACAO',
            situacao_anterior: null,
            situacao_nova: 'A',
            descricao: `Separação gravada com ${itens.length} produto(s). Situação: Aberto.`,
            data_registro: new Date()
        }, { transaction: t });

        await t.commit();

        return {
            success: true,
            orcamento_id: orcamentoId,
            contato_id: contatoId,
            sequencia: sequenciaUtilizada,
            message: "Separação de produtos gravada com sucesso."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao salvar separação em movimento_pro_orca:", erro);
        throw erro;
    }
};

module.exports.listarPendentes = async function (params) {
    try {
        const prefix = bancoEmpresa.prefixo() || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        let whereClause = "WHERE 1=1";
        const replacements = {};

        // Exclui pedidos que possuem a situação CA (Cancelado), RE (Reprovado), FI (Finalizado) e BM (Bloqueado Manualmente)
        whereClause += " AND COALESCE(TRIM(UPPER(p.SITUACAO)), '') NOT IN ('CA', 'RE', 'FI', 'BM')";

        if (params && params.situacao) {
            whereClause += " AND m.SITUACAO = :situacao";
            replacements.situacao = params.situacao;
        }

        if (params && params.orcamento_id) {
            whereClause += " AND m.ORCAMENTO_ID = :orcamento_id";
            replacements.orcamento_id = parseInt(helper.verificarDecodificarPk(params.orcamento_id), 10);
        }

        if (params && params.cliente) {
            const cliNum = parseInt(helper.verificarDecodificarPk(params.cliente), 10);
            if (!isNaN(cliNum) && String(cliNum) === String(params.cliente).trim()) {
                whereClause += " AND (c.CODIGO = :cliente_busca_num OR c.NOME LIKE :cliente_busca_nome)";
                replacements.cliente_busca_num = cliNum;
                replacements.cliente_busca_nome = `%${params.cliente}%`;
            } else {
                whereClause += " AND c.NOME LIKE :cliente_busca_nome";
                replacements.cliente_busca_nome = `%${params.cliente}%`;
            }
        }

        if (params && params.cliente_codigo) {
            whereClause += " AND c.CODIGO = :cliente_codigo";
            replacements.cliente_codigo = parseInt(helper.verificarDecodificarPk(params.cliente_codigo), 10);
        }

        if (params && params.cliente_nome) {
            whereClause += " AND c.NOME LIKE :cliente_nome";
            replacements.cliente_nome = `%${params.cliente_nome}%`;
        }

        if (params && params.vendedor) {
            const vendNum = parseInt(params.vendedor, 10);
            if (!isNaN(vendNum) && String(vendNum) === String(params.vendedor).trim()) {
                whereClause += " AND (COALESCE(v.CODIGO, p.VENDEDOR) = :vendedor_busca_num OR v.NOME LIKE :vendedor_busca_nome)";
                replacements.vendedor_busca_num = vendNum;
                replacements.vendedor_busca_nome = `%${params.vendedor}%`;
            } else {
                whereClause += " AND v.NOME LIKE :vendedor_busca_nome";
                replacements.vendedor_busca_nome = `%${params.vendedor}%`;
            }
        }

        if (params && (params.data_cadastro || params.data)) {
            const dataFiltro = String(params.data_cadastro || params.data).trim();
            if (dataFiltro) {
                whereClause += " AND DATE(p.DATA_CADASTRO) = :data_cadastro";
                replacements.data_cadastro = dataFiltro;
            }
        }

        if (params && params.vendedor_codigo) {
            whereClause += " AND COALESCE(v.CODIGO, p.VENDEDOR) = :vendedor_codigo";
            replacements.vendedor_codigo = parseInt(params.vendedor_codigo, 10);
        }

        if (params && params.vendedor_nome) {
            whereClause += " AND v.NOME LIKE :vendedor_nome";
            replacements.vendedor_nome = `%${params.vendedor_nome}%`;
        }

        const sql = `
            SELECT 
                m.ORCAMENTO_ID AS orcamento_id,
                m.SEQUENCIA AS sequencia,
                m.CONTATO_ID AS contato_id,
                MAX(m.DATA_REGISTRO) AS data_registro,
                COUNT(DISTINCT m.ID) AS total_itens,
                SUM(COALESCE(m.QTDE_SEPARADA, 0)) AS total_qtde_separada,
                SUM(COALESCE(m.QTDE_SEPARADA_EFETIVA, 0)) AS total_qtde_efetiva,
                COALESCE(MAX(m.SITUACAO), 'A') AS situacao,
                MAX(COALESCE(m.NOTA_ID, 0)) AS nota_id,
                p.ID_INTERNA AS id_interna,
                p.DATA_CADASTRO AS data_pedido,
                p.DATA_CADASTRO AS data_cadastro,
                p.SITUACAO AS pedido_situacao,
                c.CODIGO AS cliente_codigo,
                c.NOME AS cliente_nome,
                COALESCE(v.CODIGO, p.VENDEDOR) AS vendedor_codigo,
                v.NOME AS vendedor_nome
            FROM movimento_pro_orca m
            LEFT JOIN cad_orca p ON p.CODIGO = m.ORCAMENTO_ID
            LEFT JOIN ${dbPublico}.cad_clie c ON c.CODIGO = p.CLIENTE
            LEFT JOIN ${dbPublico}.cad_vend v ON v.CODIGO = p.VENDEDOR
            ${whereClause}
            GROUP BY m.ORCAMENTO_ID, m.SEQUENCIA, m.CONTATO_ID, p.ID_INTERNA, p.DATA_CADASTRO, p.SITUACAO, c.CODIGO, c.NOME, v.CODIGO, p.VENDEDOR, v.NOME
            ORDER BY m.ORCAMENTO_ID DESC, m.SEQUENCIA ASC
        `;

        const [resultados] = await database.query(sql, { replacements });

        const dadosFormatados = resultados.map(r => ({
            ...r,
            orcamento_id_encoded: helper.verificarCodificarPk(r.orcamento_id),
            cliente_codigo_encoded: r.cliente_codigo ? helper.verificarCodificarPk(r.cliente_codigo) : null,
            vendedor_codigo_encoded: r.vendedor_codigo ? helper.verificarCodificarPk(r.vendedor_codigo) : null
        }));

        return {
            total: dadosFormatados.length,
            data: dadosFormatados
        };
    } catch (erro) {
        console.error("Erro ao listar separações pendentes:", erro);
        throw erro;
    }
};

module.exports.obterItensSeparacao = async function (orcamentoId, sequencia) {
    try {
        const idOrca = parseInt(helper.verificarDecodificarPk(orcamentoId), 10);
        const seq = parseInt(sequencia, 10);
        const prefix = bancoEmpresa.prefixo() || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        const sql = `
            SELECT 
                m.ID AS movimento_id,
                m.ORCAMENTO_ID AS orcamento_id,
                m.PRO_ORCA_ID AS pro_orca_id,
                m.SEQUENCIA AS sequencia,
                m.SEQUENCIA_PRO_ORCA AS sequencia_pro_orca,
                COALESCE(m.QTDE_SEPARADA, 0) AS qtde_separada,
                COALESCE(m.QTDE_SEPARADA_EFETIVA, 0) AS qtde_separada_efetiva,
                m.CONTATO_ID AS contato_id,
                m.DATA_REGISTRO AS data_registro,
                m.SITUACAO AS situacao,
                COALESCE(m.NOTA_ID, 0) AS nota_id,
                po.PRODUTO AS produto_codigo,
                po.QUANTIDADE AS quantidade_orcada,
                po.UNIDADE AS unidade,
                cp.DESCRICAO AS produto_descricao
            FROM movimento_pro_orca m
            LEFT JOIN cad_orca p ON p.CODIGO = m.ORCAMENTO_ID
            LEFT JOIN pro_orca po ON po.CODIGO = m.PRO_ORCA_ID
            LEFT JOIN ${dbPublico}.cad_prod cp ON cp.CODIGO = po.PRODUTO
            WHERE m.ORCAMENTO_ID = ? AND m.SEQUENCIA = ?
            ORDER BY m.ID ASC
        `;

        const [itens] = await database.query(sql, { replacements: [idOrca, seq] });

        return itens.map(item => ({
            ...item,
            pro_orca_id_encoded: helper.verificarCodificarPk(item.pro_orca_id),
            produto_codigo_encoded: item.produto_codigo ? helper.verificarCodificarPk(item.produto_codigo) : null
        }));
    } catch (erro) {
        console.error("Erro ao obter itens da separação pendente:", erro);
        throw erro;
    }
};

module.exports.salvarSeparacaoEfetiva = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const sequencia = parseInt(dados.sequencia, 10);
        const itens = Array.isArray(dados.itens) ? dados.itens : [];

        if (isNaN(orcamentoId) || isNaN(sequencia)) {
            throw new Error("Parâmetros orcamento_id e sequencia são obrigatórios.");
        }

        // Não permite separação para orçamento (EA). Apenas pedidos AI e AP podem ser separados
        const pedido = await Pedido.findOne({
            where: { codigo: orcamentoId },
            transaction: t
        });
        if (pedido && (pedido.situacao === 'EA' || (pedido.situacao !== 'AI' && pedido.situacao !== 'AP'))) {
            throw new Error("Não é permitida a separação para orçamento. Apenas pedidos com situação AI ou AP podem ser separados.");
        }

        for (const item of itens) {
            const movimentoId = parseInt(item.movimento_id, 10);
            const qtdeEfetiva = parseInt(item.qtde_separada_efetiva, 10) || 0;

            const mov = await MovimentoProOrca.findOne({
                where: { id: movimentoId },
                transaction: t
            });

            if (mov) {
                const maxPermitido = parseFloat(mov.qtde_separada) || 0;
                if (qtdeEfetiva > maxPermitido) {
                    throw new Error(`A quantidade efetiva (${qtdeEfetiva}) não pode ser maior que a quantidade separada original (${maxPermitido}).`);
                }
                if (qtdeEfetiva < 0) {
                    throw new Error("A quantidade não pode ser negativa.");
                }

                await MovimentoProOrca.update({
                    qtde_separada_efetiva: qtdeEfetiva,
                    situacao: 'AL'
                }, {
                    where: { id: movimentoId },
                    transaction: t
                });
            }
        }

        // Garante que todos os itens dessa sequência fiquem como Aguardando Liberação (AL)
        await MovimentoProOrca.update({
            situacao: 'AL'
        }, {
            where: {
                orcamento_id: orcamentoId,
                sequencia: sequencia
            },
            transaction: t
        });

        // Grava no histórico a realização da conferência
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            usuario_id: parseInt(usuarioId || 0, 10),
            acao: 'CONFERENCIA',
            situacao_anterior: 'A',
            situacao_nova: 'AL',
            descricao: `Quantidades efetivas conferidas (${itens.length} itens). Separação alterada para Aguardando Liberação.`,
            data_registro: new Date()
        }, { transaction: t });

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            situacao: 'AL',
            message: "Separação efetiva confirmada com sucesso. Situação alterada para Aguardando Liberação."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao salvar separação efetiva:", erro);
        throw erro;
    }
};

module.exports.liberarSeparacao = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const sequencia = parseInt(dados.sequencia, 10);

        if (isNaN(orcamentoId) || isNaN(sequencia)) {
            throw new Error("Parâmetros orcamento_id e sequencia são obrigatórios.");
        }

        const movimentos = await MovimentoProOrca.findAll({
            where: {
                orcamento_id: orcamentoId,
                sequencia: sequencia
            },
            transaction: t
        });

        if (movimentos.length === 0) {
            throw new Error("Nenhum item encontrado para esta separação.");
        }

        // Ao liberar: muda SITUACAO para 'L' e muda qtde_separada com o mesmo valor de qtde_separada_efetiva
        for (const mov of movimentos) {
            const qtdeEfetiva = parseFloat(mov.qtde_separada_efetiva) || 0;
            await MovimentoProOrca.update({
                situacao: 'L',
                qtde_separada: qtdeEfetiva,
                faturamento_usuario_id: parseInt(usuarioId || 0, 10)
            }, {
                where: { id: mov.id },
                transaction: t
            });
        }

        // Atualiza o acumulado de QTDE_SEPARADA em pro_orca considerando apenas os itens com situacao = 'L'
        const itensOrcamento = await database.query('SELECT CODIGO AS codigo FROM pro_orca WHERE ORCAMENTO = ?', {
            replacements: [orcamentoId],
            type: database.QueryTypes.SELECT,
            transaction: t
        });

        for (let pItem of itensOrcamento) {
            const somaSeparada = await MovimentoProOrca.sum('qtde_separada', {
                where: {
                    orcamento_id: orcamentoId,
                    pro_orca_id: pItem.codigo,
                    situacao: 'L'
                },
                transaction: t
            });

            const totalSeparado = parseFloat(somaSeparada) || 0;
            await database.query('UPDATE pro_orca SET QTDE_SEPARADA = ? WHERE CODIGO = ?', {
                replacements: [totalSeparado, pItem.codigo],
                transaction: t
            });
        }

        // Registra histórico da liberação
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            usuario_id: parseInt(usuarioId || 0, 10),
            acao: 'LIBERACAO',
            situacao_anterior: 'AL',
            situacao_nova: 'L',
            descricao: `Separação liberada pelo usuário. Quantidades separadas igualadas às quantidades efetivas.`,
            data_registro: new Date()
        }, { transaction: t });

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            situacao: 'L',
            message: "Separação liberada com sucesso."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao liberar separação:", erro);
        throw erro;
    }
};

module.exports.cancelarLiberacao = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const sequencia = parseInt(dados.sequencia, 10);

        if (isNaN(orcamentoId) || isNaN(sequencia)) {
            throw new Error("Parâmetros orcamento_id e sequencia são obrigatórios.");
        }

        const movimentos = await MovimentoProOrca.findAll({
            where: {
                orcamento_id: orcamentoId,
                sequencia: sequencia
            },
            transaction: t
        });

        if (movimentos.length === 0) {
            throw new Error("Nenhum item encontrado para esta separação.");
        }

        // Bloqueia se já tiver nota_id
        const itemFaturado = movimentos.find(m => m.nota_id && parseInt(m.nota_id, 10) > 0);
        if (itemFaturado) {
            throw new Error("Não é possível cancelar a liberação: a separação já possui nota fiscal emitida.");
        }

        // Volta a situação para 'AL' (Aguardando Liberação)
        await MovimentoProOrca.update({
            situacao: 'AL'
        }, {
            where: {
                orcamento_id: orcamentoId,
                sequencia: sequencia
            },
            transaction: t
        });

        // Atualiza o acumulado de QTDE_SEPARADA em pro_orca considerando apenas os itens com situacao = 'L'
        const itensOrcamento = await database.query('SELECT CODIGO AS codigo FROM pro_orca WHERE ORCAMENTO = ?', {
            replacements: [orcamentoId],
            type: database.QueryTypes.SELECT,
            transaction: t
        });

        for (let pItem of itensOrcamento) {
            const somaSeparada = await MovimentoProOrca.sum('qtde_separada', {
                where: {
                    orcamento_id: orcamentoId,
                    pro_orca_id: pItem.codigo,
                    situacao: 'L'
                },
                transaction: t
            });

            const totalSeparado = parseFloat(somaSeparada) || 0;
            await database.query('UPDATE pro_orca SET QTDE_SEPARADA = ? WHERE CODIGO = ?', {
                replacements: [totalSeparado, pItem.codigo],
                transaction: t
            });
        }

        // Registra histórico do cancelamento de liberação
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            usuario_id: parseInt(usuarioId || 0, 10),
            acao: 'CANCELAMENTO_LIBERACAO',
            situacao_anterior: 'L',
            situacao_nova: 'AL',
            descricao: `Liberação da separação cancelada pelo usuário. Situação revertida para Aguardando Liberação.`,
            data_registro: new Date()
        }, { transaction: t });

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            sequencia: sequencia,
            situacao: 'AL',
            message: "Liberação da separação cancelada com sucesso."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao cancelar liberação:", erro);
        throw erro;
    }
};

module.exports.obterHistorico = async function (orcamentoId, sequencia) {
    try {
        const idOrca = parseInt(helper.verificarDecodificarPk(orcamentoId), 10);
        const seq = parseInt(sequencia, 10);
        const prefix = bancoEmpresa.prefixo() || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        const sql = `
            SELECT 
                h.ID AS id,
                h.ORCAMENTO_ID AS orcamento_id,
                h.SEQUENCIA AS sequencia,
                h.MOVIMENTO_ID AS movimento_id,
                h.USUARIO_ID AS usuario_id,
                h.ACAO AS acao,
                h.SITUACAO_ANTERIOR AS situacao_anterior,
                h.SITUACAO_NOVA AS situacao_nova,
                h.DESCRICAO AS descricao,
                h.DATA_REGISTRO AS data_registro,
                u.NOME AS usuario_nome,
                u.APELIDO AS usuario_apelido
            FROM movimento_pro_orca_hist h
            LEFT JOIN ${dbPublico}.cad_vend u ON u.CODIGO = h.USUARIO_ID
            WHERE h.ORCAMENTO_ID = ? AND h.SEQUENCIA = ?
            ORDER BY h.ID DESC
        `;

        const [historico] = await database.query(sql, { replacements: [idOrca, seq] });
        return (historico || []).map(h => ({
            ...h,
            usuario_nome: h.usuario_nome || h.usuario_apelido || (`Usuário #${h.usuario_id}`)
        }));
    } catch (erro) {
        console.error("Erro ao obter histórico da separação:", erro);
        throw erro;
    }
};

module.exports.addToWaitList = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        if (!dados.orcamento_id) {
            throw new Error("Identificador do orçamento não informado.");
        }
        if (!dados.pro_orca_id) {
            throw new Error("Identificador do item do pedido não informado.");
        }

        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const proOrcaId = parseInt(helper.verificarDecodificarPk(dados.pro_orca_id), 10);
        const quantidadeSeparar = parseFloat(dados.quantidade_separar) || 0;

        if (quantidadeSeparar <= 0) {
            throw new Error("A quantidade a separar deve ser maior que zero.");
        }

        let contatoId = dados.contato_id !== undefined && dados.contato_id !== null ? String(dados.contato_id).trim() : '';
        if (contatoId === 'padrao') contatoId = '';

        let contatoWhere;
        if (contatoId === '') {
            contatoWhere = { [Op.or]: ['', 'CLIENTE', null] };
        } else {
            contatoWhere = contatoId;
        }

        // Verifica sequência existente para este contato
        const movExistente = await MovimentoProOrca.findOne({
            where: {
                orcamento_id: orcamentoId,
                contato_id: contatoWhere
            },
            transaction: t
        });

        let sequenciaUtilizada;
        if (movExistente) {
            sequenciaUtilizada = movExistente.sequencia;
        } else {
            const maxSeq = await MovimentoProOrca.max('sequencia', {
                where: { orcamento_id: orcamentoId },
                transaction: t
            });
            sequenciaUtilizada = (parseInt(maxSeq, 10) || 0) + 1;
        }

        const itemCriado = await MovimentoProOrca.create({
            pro_orca_id: proOrcaId,
            orcamento_id: orcamentoId,
            separacao_usuario_id: parseInt(usuarioId || dados.usuario_id || 0, 10),
            faturamento_usuario_id: 0,
            sequencia: sequenciaUtilizada,
            sequencia_pro_orca: parseInt(dados.sequencia_pro_orca || 0, 10),
            qtde_separada: quantidadeSeparar,
            qtde_separada_efetiva: 0,
            nota_id: 0,
            contato_id: contatoId,
            liberado: 'N',
            data_registro: new Date()
        }, { transaction: t });

        await t.commit();
        return itemCriado;
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao adicionar à lista de espera de separação:", erro);
        throw erro;
    }
};

module.exports.getWaitList = async function (params) {
    try {
        const where = { liberado: 'N' };
        if (params.orcamento_id) {
            where.orcamento_id = parseInt(helper.verificarDecodificarPk(params.orcamento_id), 10);
        }
        if (params.pro_orca_id) {
            where.pro_orca_id = parseInt(helper.verificarDecodificarPk(params.pro_orca_id), 10);
        }
        if (params.contato_id !== undefined && params.contato_id !== null) {
            const cId = String(params.contato_id).trim();
            where.contato_id = (cId === '' || cId === 'padrao') ? { [Op.or]: ['', 'CLIENTE', null] } : cId;
        }

        const waitList = await MovimentoProOrca.findAll({
            where: where,
            order: [['data_registro', 'ASC'], ['id', 'ASC']]
        });

        const listaFormatada = [];
        for (let i = 0; i < waitList.length; i++) {
            const item = waitList[i].dataValues;
            const colaborador = await Colaborador.findOne({
                where: { codigo: item.separacao_usuario_id },
                attributes: ['codigo', 'nome', 'apelido']
            });
            item.usuario = colaborador ? colaborador.dataValues : { nome: "Usuário #" + item.separacao_usuario_id };
            item.quantidade_separar = parseFloat(item.qtde_separada) || 0;
            item.data_criacao = item.data_registro;
            listaFormatada.push(item);
        }

        return listaFormatada;
    } catch (erro) {
        console.error("Erro ao buscar lista de espera de separação:", erro);
        throw erro;
    }
};

module.exports.releaseSeparation = async function (dados, liberadorId) {
    const t = await database.transaction();
    try {
        const ids = Array.isArray(dados.ids) ? dados.ids : [dados.id];
        if (!ids || ids.length === 0) {
            throw new Error("Nenhum item informado para liberação.");
        }

        const itemsToRelease = await MovimentoProOrca.findAll({
            where: {
                id: ids,
                liberado: 'N'
            },
            transaction: t
        });

        if (itemsToRelease.length === 0) {
            throw new Error("Itens pendentes não encontrados para liberação.");
        }

        // Atualiza os registros para liberado = 'S'
        await MovimentoProOrca.update({
            liberado: 'S',
            data_registro: new Date()
        }, {
            where: { id: ids },
            transaction: t
        });

        // Para cada item liberado, atualiza o acumulado de QTDE_SEPARADA em pro_orca (apenas onde liberado = 'S')
        const atualizados = new Set();
        for (const item of itemsToRelease) {
            const key = `${item.orcamento_id}_${item.pro_orca_id}`;
            if (!atualizados.has(key)) {
                atualizados.add(key);

                const somaSeparada = await MovimentoProOrca.sum('qtde_separada', {
                    where: {
                        orcamento_id: item.orcamento_id,
                        pro_orca_id: item.pro_orca_id,
                        liberado: 'S'
                    },
                    transaction: t
                });

                const totalSeparado = parseFloat(somaSeparada) || 0;
                await PedidoItem.update(
                    { qtd_separada: totalSeparado },
                    { where: { codigo: item.pro_orca_id }, transaction: t }
                );
                await database.query('UPDATE pro_orca SET QTDE_SEPARADA = ? WHERE CODIGO = ?', {
                    replacements: [totalSeparado, item.pro_orca_id],
                    transaction: t
                });
            }
        }

        await t.commit();
        return { success: true, message: `${itemsToRelease.length} separação(ões) liberada(s) com sucesso.` };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao liberar separação:", erro);
        throw erro;
    }
};

module.exports.obterProdutosParaSeparacaoApp = async function (orcamentoId) {
    try {
        const idOrca = parseInt(helper.verificarDecodificarPk(orcamentoId), 10);
        const prefix = bancoEmpresa.prefixo() || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        // 1. Busca dados do Pedido e Empresa
        const pedido = await Pedido.findOne({
            where: { codigo: idOrca }
        });
        if (!pedido) {
            throw new Error(`Pedido #${idOrca} não encontrado.`);
        }

        const empresaId = pedido.filial || pedido.filial_id || 1;

        // 2. Busca parâmetros da empresa
        const EmpresaParametros = require('../../models/parametro/empresa_parametros');
        let paramsEmpresa = await EmpresaParametros.findOne({
            where: { empresa_id: empresaId }
        });
        const parametros = paramsEmpresa ? paramsEmpresa.dataValues : {
            separacao_cegas: 'N',
            permitir_encerrar_pendente: 'N',
            habilitar_separacao_caixa: 'S',
            nomenclatura_caixa: 'Caixa'
        };

        // 3. Busca itens do pedido com endereçamento, código de barras e detalhes cadastrais completos
        const sql = `
            SELECT 
                po.CODIGO AS pro_orca_id,
                po.ORCAMENTO AS orcamento_id,
                po.PRODUTO AS produto_id,
                po.SEQUENCIA AS sequencia_pro_orca,
                po.QUANTIDADE AS quantidade_orcada,
                COALESCE(mpo.qtde_separada, po.QTDE_SEPARADA, 0) AS quantidade_separada,
                po.UNIDADE AS unidade,
                cp.DESCRICAO AS produto_descricao,
                IF(UPPER(cp.CONTR_LOTE_SERIE) = 'S', 1, 0) AS controla_lote,
                cp.NUM_FABRICANTE AS num_fabricante,
                cp.NUM_ORIGINAL AS num_original,
                cp.NUM_ORIGINAL AS identificacao_1,
                cp.OUTRO_COD AS outro_cod,
                cp.OUTRO_COD AS identificacao_2,
                cpg.NOME AS grupo_nome,
                sg.DESCRICAO AS subgrupo_nome,
                pm.DESCRICAO AS marca_nome,
                COALESCE(mp.DESCRICAO, cm.DESCRICAO, '') AS modelo_nome,
                up.CODIGO_BARRAS AS codigo_barras,
                e.nome AS enderecamento_nome,
                e.codigo AS enderecamento_codigo
            FROM pro_orca po
            INNER JOIN ${dbPublico}.cad_prod cp ON cp.CODIGO = po.PRODUTO
            LEFT JOIN ${dbPublico}.cad_pgru cpg ON cpg.CODIGO = cp.GRUPO
            LEFT JOIN ${dbPublico}.subgrupos sg ON sg.CODIGO = cp.SUBGRUPO
            LEFT JOIN ${dbPublico}.cad_pmar pm ON pm.CODIGO = cp.MARCA
            LEFT JOIN ${dbPublico}.modelo_produto mp ON mp.ID = cp.ID_MODELO
            LEFT JOIN ${dbPublico}.cad_mode cm ON cm.CODIGO = cp.ID_MODELO
            LEFT JOIN ${dbPublico}.unid_prod up ON up.PRODUTO = po.PRODUTO AND (up.PADR_SAI = 'S' OR up.PADR_ENT = 'S')
            LEFT JOIN vinculo_prod_enderecamento vpe ON vpe.produto_id = po.PRODUTO
            LEFT JOIN enderecamento e ON e.codigo = vpe.enderecamento_id AND e.ativo = 1
            LEFT JOIN movimento_pro_orca mpo ON mpo.orcamento_id = po.ORCAMENTO AND mpo.pro_orca_id = po.CODIGO
            WHERE po.ORCAMENTO = ?
            GROUP BY po.CODIGO
        `;

        const [itens] = await database.query(sql, { replacements: [idOrca] });

        // 4. Ordenação natural de endereçamento crescente (ex: A1-1 < A1-2 < A2-1)
        itens.sort((a, b) => {
            const endA = a.enderecamento_nome ? String(a.enderecamento_nome).trim() : 'ZZZZZZZZ';
            const endB = b.enderecamento_nome ? String(b.enderecamento_nome).trim() : 'ZZZZZZZZ';
            return endA.localeCompare(endB, undefined, { numeric: true, sensitivity: 'base' });
        });

        // 4.1 Lotes/séries já separados (lotes_series_orca, só leitura): o app abre a escolha de lotes já preenchida
        const lotesPorSequencia = new Map();
        if (itens.some((i) => Number(i.controla_lote) === 1)) {
            const separados = await database.query(`
                SELECT lso.SEQUENCIA AS sequencia, ls.CODIGO AS lote_serie_id, TRIM(ls.LOTE) AS lote, TRIM(ls.SERIE) AS serie,
                    IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), '') AS validade, lso.QTDE_SEPARADA AS quantidade
                FROM lotes_series_orca lso JOIN ${dbPublico}.lotes_series ls ON ls.CODIGO = lso.LOTE_SERIE
                WHERE lso.ORCAMENTO = ? AND lso.LIG_ID_PRODUCAO IS NULL AND lso.QTDE_SEPARADA > 0
                ORDER BY lso.CODIGO`, { replacements: [idOrca], type: database.QueryTypes.SELECT });
            for (const l of separados) {
                const k = Number(l.sequencia);
                if (!lotesPorSequencia.has(k)) lotesPorSequencia.set(k, []);
                lotesPorSequencia.get(k).push({ lote_serie_id: Number(l.lote_serie_id), lote: l.lote || '', serie: l.serie || '', validade: l.validade || '', quantidade: parseFloat(l.quantidade) || 0 });
            }
        }

        // 5. Verifica se já existe separação em andamento ou registrada para este pedido
        let movExistente = null;
        try {
            movExistente = await MovimentoProOrca.findOne({
                where: { orcamento_id: idOrca },
                attributes: ['id', 'orcamento_id', 'caixa_id', 'data_inicio_separacao', 'data_fim_separacao'],
                order: [['id', 'DESC']]
            });
        } catch (eMov) {
            console.warn("Aviso ao consultar movimento_pro_orca existente:", eMov.message);
        }

        let separacaoIniciada = false;
        let caixaAtual = null;
        const comCarrinho = parametros.habilitar_separacao_caixa !== 'N';

        if (movExistente && movExistente.data_inicio_separacao && !movExistente.data_fim_separacao) {
            separacaoIniciada = true;
            if (movExistente.caixa_id && comCarrinho) {
                try {
                    const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
                    const caixa = await CaixaCarrinho.findOne({ where: { id: movExistente.caixa_id } });
                    caixaAtual = caixa ? caixa.dataValues : null;
                } catch (eCx) {
                    console.warn("Aviso ao consultar caixa vinculado:", eCx.message);
                }
            }
        }

        return {
            orcamento_id: idOrca,
            pedido_id_encoded: helper.verificarCodificarPk(idOrca),
            id_interna: pedido.id_interna,
            cliente_id: pedido.cliente,
            filial_id: empresaId,
            // Setor do pedido: de onde saem os lotes da separação (saldo e reserva)
            setor_id: pedido.setor_id || 0,
            situacao_pedido: pedido.situacao,
            status_pedido: pedido.status,
            separacao_iniciada: separacaoIniciada,
            data_inicio_separacao: movExistente ? movExistente.data_inicio_separacao : null,
            caixa_atual: caixaAtual,
            parametros: {
                separacao_cegas: parametros.separacao_cegas === 'S',
                permitir_encerrar_pendente: parametros.permitir_encerrar_pendente === 'S',
                habilitar_separacao_caixa: comCarrinho,
                nomenclatura_caixa: parametros.nomenclatura_caixa || 'Caixa'
            },
            produtos: itens.map(item => ({
                ...item,
                pro_orca_id_encoded: helper.verificarCodificarPk(item.pro_orca_id),
                produto_id_encoded: helper.verificarCodificarPk(item.produto_id),
                quantidade_orcada: parseFloat(item.quantidade_orcada || 0),
                quantidade_separada: parseFloat(item.quantidade_separada || 0),
                quantidade_bipada_app: 0,
                codigo_barras: item.codigo_barras || String(item.produto_id),
                controla_lote: Number(item.controla_lote) === 1,
                lotes: lotesPorSequencia.get(Number(item.sequencia_pro_orca)) || []
            }))
        };
    } catch (erro) {
        console.error("Erro ao obter produtos para separação no app:", erro);
        throw erro;
    }
};

/** Erro da separação com status HTTP e dados para a tela (ex.: 409 com quem está separando). */
class ErroSeparacao extends Error {
    constructor(status, mensagem, dados = {}) { super(mensagem); this.status = status; this.dados = dados; }
}
module.exports.ErroSeparacao = ErroSeparacao;
module.exports.separacaoDeOutro = (...a) => separacaoDeOutro(...a);
module.exports.separacaoNoAplicativo = (...a) => separacaoNoAplicativo(...a);
module.exports.conferenciaNoWindows = (...a) => conferenciaNoWindows(...a);
module.exports.anotarObservacao = (...a) => anotarObservacao(...a);
module.exports.dataHoraBr = (...a) => dataHoraBr(...a);

const dataHoraBr = (d) => {
    const z = (n) => String(n).padStart(2, '0');
    return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}`;
};

/**
 * Quem está separando o pedido agora, fora o próprio usuário: no aplicativo (itens com início e sem fim em
 * movimento_pro_orca) ou na conferência do SAX Separação de Windows. Devolve { origem, usuario_id, nome, desde,
 * estacao } ou null.
 */
async function separacaoDeOutro(t, orcamentoId, idUsuario) {
    return (await separacaoNoAplicativo(t, orcamentoId, idUsuario)) || conferenciaNoWindows(t, orcamentoId);
}

/** Separação em andamento no aplicativo de celular por outro usuário (idUsuario = 0: de qualquer usuário). */
async function separacaoNoAplicativo(t, orcamentoId, idUsuario) {
    const [app] = await database.query(`SELECT m.SEPARACAO_USUARIO_ID AS usuario_id, MIN(m.DATA_INICIO_SEPARACAO) AS desde,
            COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME) AS nome
        FROM movimento_pro_orca m LEFT JOIN ${bancoEmpresa.prefixo()}_publico.cad_vend v ON v.CODIGO = m.SEPARACAO_USUARIO_ID
        WHERE m.ORCAMENTO_ID = ? AND m.DATA_INICIO_SEPARACAO IS NOT NULL AND m.DATA_FIM_SEPARACAO IS NULL
          AND IFNULL(m.SEPARACAO_USUARIO_ID, 0) > 0 AND m.SEPARACAO_USUARIO_ID <> ?
        GROUP BY m.SEPARACAO_USUARIO_ID, nome ORDER BY desde DESC LIMIT 1`,
    { replacements: [orcamentoId, idUsuario], type: database.QueryTypes.SELECT, transaction: t });
    if (app && Number(app.usuario_id) > 0) return { origem: 'APLICATIVO', usuario_id: Number(app.usuario_id), nome: String(app.nome || `Usuário ${app.usuario_id}`).trim(), desde: app.desde ? new Date(app.desde) : null, estacao: '' };
    return null;
}

/**
 * Conferência em andamento no SAX Separação de Windows: a versão pela API segura a trava de principal.separacao_trava
 * (válida enquanto a estação manda o sinal; services/vendas/conferencia/trava.js); as estações com a versão antiga
 * seguram GET_LOCK('sax_separacao_<prefixo>_<pedido>') enquanto o pedido está aberto (solto se o programa cair), no
 * mesmo servidor MySQL — as duas valem até todas as estações migrarem.
 */
async function conferenciaNoWindows(t, orcamentoId) {
    const [trava] = await database.query(`SELECT USUARIO_ID AS usuario_id, APELIDO AS nome, ESTACAO AS estacao, INICIO AS desde
        FROM ${bancoEmpresa.prefixo()}_principal.separacao_trava WHERE ORCAMENTO = ? AND VALIDADE > NOW()`, {
        replacements: [orcamentoId], type: database.QueryTypes.SELECT, transaction: t,
    }).catch(() => [null]); // base sem o script_conferencia_api.sql: só o GET_LOCK
    if (trava) {
        return { origem: 'SAX_SEPARACAO', usuario_id: Number(trava.usuario_id) || 0, nome: String(trava.nome || '').trim() || 'outra estação',
            desde: trava.desde ? new Date(trava.desde) : null, estacao: String(trava.estacao || '').trim() };
    }
    const [lock] = await database.query('SELECT IS_USED_LOCK(?) AS conexao', {
        replacements: [`sax_separacao_${bancoEmpresa.prefixo()}_${orcamentoId}`], type: database.QueryTypes.SELECT, transaction: t,
    }).catch(() => [null]);
    if (lock && lock.conexao) {
        const [sessao] = await database.query(`SELECT USUARIO_ID AS usuario_id, APELIDO AS nome, ESTACAO AS estacao, INICIO AS desde
            FROM ${bancoEmpresa.prefixo()}_xlog.separacao_sessao WHERE ORCAMENTO = ? AND RESULTADO = 'A' ORDER BY ID DESC LIMIT 1`,
        { replacements: [orcamentoId], type: database.QueryTypes.SELECT, transaction: t }).catch(() => []);
        return { origem: 'SAX_SEPARACAO', usuario_id: sessao ? Number(sessao.usuario_id) : 0, nome: sessao ? String(sessao.nome || '').trim() : 'outra estação',
            desde: sessao && sessao.desde ? new Date(sessao.desde) : null, estacao: sessao ? String(sessao.estacao || '').trim() : '' };
    }
    return null;
}

/** Linha no histórico de observações do pedido (obs_orc, tipo VENDAS), como "iniciou separação" já fazia. */
async function anotarObservacao(t, orcamentoId, idUsuario, texto, agora, limite = 250) {
    const z = (n) => String(n).padStart(2, '0');
    await ObsOrc.create({
        orcamento: orcamentoId, usuario: idUsuario,
        data_cadastro: `${agora.getFullYear()}-${z(agora.getMonth() + 1)}-${z(agora.getDate())}`,
        hora_cadastro: `${z(agora.getHours())}:${z(agora.getMinutes())}:${z(agora.getSeconds())}`,
        observacao: String(texto).slice(0, limite), sincronizado: 0, tipo: 'VENDAS',
    }, { transaction: t });
}

module.exports.iniciarSeparacaoApp = async function (dados, usuarioId, { podeAssumir = false } = {}) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const idUsuario = parseInt(usuarioId || dados.usuario_id || 0, 10);
        let caixaId = dados.caixa_id ? parseInt(helper.verificarDecodificarPk(dados.caixa_id), 10) : null;

        if (isNaN(orcamentoId) || orcamentoId <= 0) {
            throw new Error("Identificador do pedido inválido.");
        }

        const dataAgora = new Date();
        const padZero = (n) => String(n).padStart(2, '0');
        const dataFormatada = `${dataAgora.getFullYear()}-${padZero(dataAgora.getMonth() + 1)}-${padZero(dataAgora.getDate())}`;
        const horaFormatada = `${padZero(dataAgora.getHours())}:${padZero(dataAgora.getMinutes())}:${padZero(dataAgora.getSeconds())}`;

        // 1. Busca o pedido e obtém dados do usuário e parâmetros da empresa
        const pedido = await Pedido.findOne({ where: { codigo: orcamentoId }, transaction: t });
        if (!pedido) {
            throw new Error(`Pedido #${orcamentoId} não encontrado.`);
        }
        const empresaId = pedido.filial || pedido.filial_id || 1;

        let nomeUsuario = dados.usuario_nome || dados.usuario_apelido;
        if (!nomeUsuario && idUsuario > 0) {
            const colab = await Colaborador.findOne({ where: { codigo: idUsuario }, attributes: ['apelido', 'nome'] });
            if (colab) {
                nomeUsuario = colab.apelido || colab.nome;
            }
        }
        if (!nomeUsuario) {
            nomeUsuario = `Usuário ${idUsuario}`;
        }

        // Um separador por pedido: trava a linha do pedido (dois inícios ao mesmo tempo esperam um pelo outro) e recusa
        // se outra pessoa já está separando, no aplicativo ou na conferência do SAX Separação. Quem tem a 580.06
        // (Assumir a separação de outro colaborador) pode assumir a do aplicativo, enviando assumir = true.
        await database.query('SELECT CODIGO FROM cad_orca WHERE CODIGO = ? FOR UPDATE', { replacements: [orcamentoId], transaction: t });
        const outro = await separacaoDeOutro(t, orcamentoId, idUsuario);
        let assumiuDe = null;
        if (outro) {
            const desde = outro.desde ? ` desde ${dataHoraBr(outro.desde)}` : '';
            if (outro.origem === 'SAX_SEPARACAO') {
                throw new ErroSeparacao(409, `O pedido ${orcamentoId} está em conferência por ${outro.nome}${outro.estacao ? ` na estação ${outro.estacao}` : ''}${desde} (SAX Separação).`, { em_separacao: outro, pode_assumir: false });
            }
            const querAssumir = dados.assumir === true || dados.assumir === 'true' || dados.assumir === 'S';
            if (!querAssumir || !podeAssumir) {
                throw new ErroSeparacao(409, `O pedido ${orcamentoId} já está sendo separado por ${outro.nome}${desde}.${podeAssumir ? '' : ' Para assumir a separação é preciso a permissão Cadastros > Colaboradores > Configurar Permissões > Vendas - Separação de pedidos > Assumir a separação de outro colaborador (580.06).'}`,
                    { em_separacao: outro, pode_assumir: !!podeAssumir });
            }
            assumiuDe = outro;
        }
        // Retomada pelo mesmo separador (o aplicativo chama o início a cada vez que abre o pedido): sem nova observação
        const [proprio] = await database.query(`SELECT COUNT(*) AS qtd FROM movimento_pro_orca WHERE ORCAMENTO_ID = ? AND SEPARACAO_USUARIO_ID = ?
            AND DATA_INICIO_SEPARACAO IS NOT NULL AND DATA_FIM_SEPARACAO IS NULL`, { replacements: [orcamentoId, idUsuario], type: database.QueryTypes.SELECT, transaction: t });
        const retomada = !assumiuDe && Number(proprio && proprio.qtd) > 0;
        if (!retomada) await anotarObservacao(t, orcamentoId, idUsuario, assumiuDe
            ? `Separação assumida por ${nomeUsuario} em ${dataHoraBr(dataAgora)} (estava com ${assumiuDe.nome}${assumiuDe.desde ? ` desde ${dataHoraBr(assumiuDe.desde)}` : ''})`
            : `Separação iniciada por ${nomeUsuario} em ${dataHoraBr(dataAgora)}`, dataAgora);

        // Verifica parâmetro de status para iniciar a separação
        const paramsEmpresa = await EmpresaParametros.findOne({
            where: { empresa_id: empresaId },
            transaction: t
        });
        // "Separação com carrinho obrigatória" = N: o carrinho enviado é ignorado (não vincula nem reserva)
        if (!separacaoComCarrinho(paramsEmpresa)) caixaId = null;

        if (paramsEmpresa && paramsEmpresa.status_iniciar_separacao && parseInt(paramsEmpresa.status_iniciar_separacao, 10) > 0) {
            const statusInicio = parseInt(paramsEmpresa.status_iniciar_separacao, 10);
            if (pedido.status !== statusInicio) {
                await pedido.update({ status: statusInicio }, { transaction: t });
            }

            // A observação "Separação iniciada por ..." já foi gravada acima (com ou sem status configurado)

            // Inserir registro no log_status
            try {
                await LogStatus.create({
                    id_status: statusInicio,
                    orcamento: orcamentoId,
                    apelido: nomeUsuario,
                    computador: 'APLICATIVO',
                    data: dataFormatada,
                    hora: horaFormatada,
                    historico: 'Iniciou separação pelo aplicativo'
                });
            } catch (errLogSt) {
                console.error("Erro ao registrar log_status ao iniciar separação:", errLogSt);
            }
        }

        // 2. Se informou caixa, atualiza o status do caixa para EM_USO e registra histórico
        const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
        const CaixaCarrinhoHistorico = require('../../models/vendas/caixa_carrinho_historico');

        let nomeCaixa = 'Sem caixa';
        if (caixaId && caixaId > 0) {
            const caixa = await CaixaCarrinho.findOne({ where: { id: caixaId }, transaction: t });
            // Carrinho aguardando conferência de outro pedido: bloqueado até a conferência (ou a liberação no SAX Separação)
            if (caixa && String(caixa.situacao || '').toUpperCase() === 'AC' && Number(caixa.pedido_atual_id) !== orcamentoId) {
                throw new ErroSeparacao(409, `O carrinho ${caixa.nome} (${caixa.codigo}) está aguardando a conferência${caixa.pedido_atual_id ? ` do pedido ${caixa.pedido_atual_id}` : ''} e só fica livre depois dela. Use outro carrinho.`, { carrinho_aguardando: true });
            }
            if (caixa) {
                nomeCaixa = caixa.nome;
                await caixa.update({
                    situacao: 'U',
                    usuario_atual_id: idUsuario,
                    pedido_atual_id: orcamentoId,
                    data_vinculo: dataAgora,
                    data_alteracao: dataAgora
                }, { transaction: t });

                // Registra início de uso no histórico do caixa
                await CaixaCarrinhoHistorico.create({
                    caixa_id: caixaId,
                    empresa_id: caixa.empresa_id,
                    usuario_id: idUsuario,
                    pedido_id: orcamentoId,
                    data_inicio: dataAgora,
                    data_fim: null,
                    status: 'INICIADO',
                    observacao: `Separação iniciada no aplicativo pelo usuário ID ${idUsuario} para o pedido #${orcamentoId}`,
                    data_cadastro: dataAgora
                }, { transaction: t });
            }
        }

        // 3. Busca itens do orçamento (pro_orca)
        const itensOrcamento = await database.query('SELECT CODIGO AS codigo, SEQUENCIA AS sequencia, QUANTIDADE AS quantidade FROM pro_orca WHERE ORCAMENTO = ?', {
            replacements: [orcamentoId],
            type: database.QueryTypes.SELECT,
            transaction: t
        });

        if (itensOrcamento.length === 0) {
            throw new Error("O pedido não possui produtos cadastrados para separação.");
        }

        // Determina sequência em movimento_pro_orca
        const movExistente = await MovimentoProOrca.findOne({
            where: { orcamento_id: orcamentoId },
            order: [['sequencia', 'DESC']],
            transaction: t
        });
        const sequenciaUtilizada = movExistente ? movExistente.sequencia : 1;

        // Atualiza ou insere em movimento_pro_orca marcando início da separação
        for (const item of itensOrcamento) {
            const registroItem = await MovimentoProOrca.findOne({
                where: {
                    orcamento_id: orcamentoId,
                    pro_orca_id: item.codigo
                },
                transaction: t
            });

            if (registroItem) {
                await registroItem.update({
                    separacao_usuario_id: idUsuario,
                    caixa_id: caixaId,
                    data_inicio_separacao: dataAgora,
                    origem: 'APLICATIVO',
                    situacao: 'A'
                }, { transaction: t });
            } else {
                await MovimentoProOrca.create({
                    pro_orca_id: item.codigo,
                    orcamento_id: orcamentoId,
                    separacao_usuario_id: idUsuario,
                    faturamento_usuario_id: 0,
                    sequencia: sequenciaUtilizada,
                    sequencia_pro_orca: item.sequencia || 0,
                    qtde_separada: 0,
                    qtde_separada_efetiva: 0,
                    nota_id: 0,
                    contato_id: '',
                    caixa_id: caixaId,
                    data_inicio_separacao: dataAgora,
                    origem: 'APLICATIVO',
                    situacao: 'A',
                    data_registro: dataAgora
                }, { transaction: t });
            }
        }

        // 3. Registra histórico em movimento_pro_orca_hist
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequenciaUtilizada,
            usuario_id: idUsuario,
            acao: 'INICIO_SEPARACAO_APP',
            situacao_anterior: null,
            situacao_nova: 'A',
            descricao: `Separação iniciada no aplicativo. Caixa: ${nomeCaixa} (ID: ${caixaId || 'Nenhum'}), Usuário ID: ${idUsuario}, Data/Hora: ${dataAgora.toLocaleString('pt-BR')}`,
            data_registro: dataAgora
        }, { transaction: t });

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            caixa_id: caixaId,
            data_inicio_separacao: dataAgora,
            message: "Separação iniciada com sucesso no aplicativo."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao iniciar separação pelo app:", erro);
        throw erro;
    }
};

module.exports.encerrarSeparacaoApp = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const idUsuario = parseInt(usuarioId || dados.usuario_id || 0, 10);
        let caixaId = dados.caixa_id ? parseInt(helper.verificarDecodificarPk(dados.caixa_id), 10) : null;
        const itensSeparados = Array.isArray(dados.itens) ? dados.itens : [];

        if (isNaN(orcamentoId) || orcamentoId <= 0) {
            throw new Error("Identificador do pedido inválido.");
        }

        const dataAgora = new Date();

        // 1. Busca pedido e parâmetros da empresa
        const pedido = await Pedido.findOne({ where: { codigo: orcamentoId }, transaction: t });
        if (!pedido) {
            throw new Error(`Pedido #${orcamentoId} não encontrado.`);
        }
        const empresaId = pedido.filial || pedido.filial_id || 1;

        // Quem assumiu a separação é quem finaliza: o separador anterior recebe 409
        await database.query('SELECT CODIGO FROM cad_orca WHERE CODIGO = ? FOR UPDATE', { replacements: [orcamentoId], transaction: t });
        const outro = await separacaoDeOutro(t, orcamentoId, idUsuario);
        if (outro) {
            throw new ErroSeparacao(409, `O pedido ${orcamentoId} está sendo separado por ${outro.nome}${outro.desde ? ` desde ${dataHoraBr(outro.desde)}` : ''}${outro.origem === 'SAX_SEPARACAO' ? ' (conferência no SAX Separação)' : ''}: a separação não foi finalizada.`, { em_separacao: outro });
        }

        const EmpresaParametros = require('../../models/parametro/empresa_parametros');
        let paramsEmpresa = await EmpresaParametros.findOne({
            where: { empresa_id: empresaId },
            transaction: t
        });
        const permitirPendente = paramsEmpresa ? paramsEmpresa.permitir_encerrar_pendente === 'S' : false;
        const comCarrinho = separacaoComCarrinho(paramsEmpresa);
        if (!comCarrinho) caixaId = null;

        // 2. Validação se pode encerrar faltando itens
        const itensOrcamento = await database.query(
            'SELECT CODIGO AS codigo, SEQUENCIA AS sequencia, QUANTIDADE AS quantidade, PRODUTO AS produto_id FROM pro_orca WHERE ORCAMENTO = ?',
            { replacements: [orcamentoId], type: database.QueryTypes.SELECT, transaction: t }
        );

        let itensFaltando = [];
        for (const itemOrca of itensOrcamento) {
            const sepItem = itensSeparados.find(i => parseInt(helper.verificarDecodificarPk(i.pro_orca_id), 10) === itemOrca.codigo);
            const qtdSeparada = sepItem ? parseFloat(sepItem.quantidade_separada) || 0 : 0;
            const qtdOrcada = parseFloat(itemOrca.quantidade) || 0;

            if (qtdSeparada < qtdOrcada) {
                itensFaltando.push({
                    pro_orca_id: itemOrca.codigo,
                    produto_id: itemOrca.produto_id,
                    quantidade_orcada: qtdOrcada,
                    quantidade_separada: qtdSeparada,
                    diferenca: qtdOrcada - qtdSeparada
                });
            }
        }

        if (itensFaltando.length > 0 && !permitirPendente) {
            throw new Error(`Não é permitido encerrar a separação com itens pendentes. Há ${itensFaltando.length} produto(s) com quantidade pendente.`);
        }

        // 2.1 Lotes/séries da separação (lotes_series_orca) pela rotina única de estoque: item de produto que controla
        // lote informa os lotes da quantidade separada; o disponível é o saldo do lote no setor do pedido menos o separado
        // em outros pedidos (422 com os problemas). Não mexe em saldo: a baixa do lote é feita pela nota.
        const estoque = require('../estoque/movimento');
        const reservaLotes = await estoque.reservarLotesOrca({
            orcamento: orcamentoId,
            setor: pedido.setor_id,
            itens: itensOrcamento.map((itemOrca) => {
                const sepItem = itensSeparados.find(i => parseInt(helper.verificarDecodificarPk(i.pro_orca_id), 10) === itemOrca.codigo);
                return {
                    sequencia: itemOrca.sequencia,
                    produto: itemOrca.produto_id,
                    quantidade: sepItem ? parseFloat(sepItem.quantidade_separada) || 0 : 0,
                    lotes: sepItem && Array.isArray(sepItem.lotes) ? sepItem.lotes : [],
                };
            }),
        }, { transaction: t });

        // 3. Atualiza os registros na mesma tabela de separação pendente do saxweb (movimento_pro_orca)
        const movExistente = await MovimentoProOrca.findOne({
            where: { orcamento_id: orcamentoId },
            order: [['sequencia', 'DESC']],
            transaction: t
        });
        const sequenciaUtilizada = movExistente ? movExistente.sequencia : 1;

        for (const itemOrca of itensOrcamento) {
            const sepItem = itensSeparados.find(i => parseInt(helper.verificarDecodificarPk(i.pro_orca_id), 10) === itemOrca.codigo);
            const qtdSeparada = sepItem ? parseFloat(sepItem.quantidade_separada) || 0 : 0;

            const registroItem = await MovimentoProOrca.findOne({
                where: {
                    orcamento_id: orcamentoId,
                    pro_orca_id: itemOrca.codigo
                },
                transaction: t
            });

            if (registroItem) {
                await registroItem.update({
                    qtde_separada: qtdSeparada,
                    qtde_separada_efetiva: qtdSeparada,
                    separacao_usuario_id: idUsuario,
                    caixa_id: caixaId,
                    data_fim_separacao: dataAgora,
                    origem: 'APLICATIVO',
                    situacao: 'A',
                    data_registro: dataAgora
                }, { transaction: t });
            } else {
                await MovimentoProOrca.create({
                    pro_orca_id: itemOrca.codigo,
                    orcamento_id: orcamentoId,
                    separacao_usuario_id: idUsuario,
                    faturamento_usuario_id: 0,
                    sequencia: sequenciaUtilizada,
                    sequencia_pro_orca: 0,
                    qtde_separada: qtdSeparada,
                    qtde_separada_efetiva: qtdSeparada,
                    nota_id: 0,
                    contato_id: '',
                    caixa_id: caixaId,
                    data_inicio_separacao: dataAgora,
                    data_fim_separacao: dataAgora,
                    origem: 'APLICATIVO',
                    situacao: 'A',
                    data_registro: dataAgora
                }, { transaction: t });
            }
        }

        // 4. Se havia caixa vinculado, encerra histórico e libera o caixa para AC desvinculando o usuário
        const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
        const CaixaCarrinhoHistorico = require('../../models/vendas/caixa_carrinho_historico');

        // Sem carrinho obrigatório não se mexe em carrinho (o do movimento só se a separação começou com carrinho)
        let idCaixaFinalizar = caixaId || (movExistente ? movExistente.caixa_id : null);
        if (idCaixaFinalizar && idCaixaFinalizar > 0) {
            await CaixaCarrinho.update({
                situacao: 'AC',
                usuario_atual_id: null,
                data_alteracao: dataAgora
            }, { 
                where: { id: idCaixaFinalizar }, 
                transaction: t 
            });
        }

        // Garante a liberação de qualquer carrinho que esteja vinculado a este operador
        if (comCarrinho) await CaixaCarrinho.update({
            situacao: 'AC',
            usuario_atual_id: null,
            data_alteracao: dataAgora
        }, {
            where: {
                usuario_atual_id: idUsuario,
                [Op.or]: [
                    { pedido_atual_id: orcamentoId },
                    { situacao: { [Op.in]: ['U', 'EM_USO'] } }
                ]
            },
            transaction: t
        });

        // Atualiza histórico do caixa para finalizado
        await CaixaCarrinhoHistorico.update({
            data_fim: dataAgora,
            status: 'FINALIZADO',
            observacao: `Separação finalizada no app pelo usuário ID ${idUsuario}. Itens pendentes: ${itensFaltando.length}`
        }, {
            where: {
                [Op.or]: [
                    { pedido_id: orcamentoId },
                    { usuario_id: idUsuario, status: 'INICIADO' }
                ]
            },
            transaction: t
        });

        // Garante que todos os registros deste orçamento fiquem com data_fim_separacao preenchida
        await MovimentoProOrca.update({
            data_fim_separacao: dataAgora
        }, {
            where: {
                orcamento_id: orcamentoId,
                data_fim_separacao: null
            },
            transaction: t
        });

        // 5. Registra encerramento no histórico de separação
        await MovimentoProOrcaHist.create({
            orcamento_id: orcamentoId,
            sequencia: sequenciaUtilizada,
            usuario_id: idUsuario,
            acao: 'ENCERRAMENTO_SEPARACAO_APP',
            situacao_anterior: 'A',
            situacao_nova: 'A',
            descricao: `Separação encerrada pelo aplicativo com ${itensSeparados.length} itens conferidos. Itens pendentes: ${itensFaltando.length}. Caixa liberado.`,
            data_registro: dataAgora
        }, { transaction: t });

        // 6. Atualiza o status do pedido para o status configurado ao finalizar a separação
        if (paramsEmpresa && paramsEmpresa.status_finalizar_separacao && parseInt(paramsEmpresa.status_finalizar_separacao, 10) > 0) {
            const statusFim = parseInt(paramsEmpresa.status_finalizar_separacao, 10);
            await pedido.update({ status: statusFim }, { transaction: t });

            let nomeUsuario = dados.usuario_nome || dados.usuario_apelido;
            if (!nomeUsuario && idUsuario > 0) {
                const colab = await Colaborador.findOne({ where: { codigo: idUsuario }, attributes: ['apelido', 'nome'] });
                if (colab) {
                    nomeUsuario = colab.apelido || colab.nome;
                }
            }
            if (!nomeUsuario) nomeUsuario = `Usuário ${idUsuario}`;

            const padZero = (n) => String(n).padStart(2, '0');
            const dataFormatada = `${dataAgora.getFullYear()}-${padZero(dataAgora.getMonth() + 1)}-${padZero(dataAgora.getDate())}`;
            const horaFormatada = `${padZero(dataAgora.getHours())}:${padZero(dataAgora.getMinutes())}:${padZero(dataAgora.getSeconds())}`;

            try {
                await LogStatus.create({
                    id_status: statusFim,
                    orcamento: orcamentoId,
                    apelido: nomeUsuario,
                    computador: 'APLICATIVO',
                    data: dataFormatada,
                    hora: horaFormatada,
                    historico: 'Finalizou separação pelo aplicativo'
                });
            } catch (errLogSt) {
                console.error("Erro ao registrar log_status ao finalizar separação:", errLogSt);
            }
        }

        // Histórico de observações do pedido: quem finalizou e quando (sempre, com ou sem status configurado)
        let nomeFim = dados.usuario_nome || dados.usuario_apelido;
        if (!nomeFim && idUsuario > 0) {
            const colab = await Colaborador.findOne({ where: { codigo: idUsuario }, attributes: ['apelido', 'nome'] });
            if (colab) nomeFim = colab.apelido || colab.nome;
        }
        await anotarObservacao(t, orcamentoId, idUsuario, `Separação finalizada por ${nomeFim || `Usuário ${idUsuario}`} em ${dataHoraBr(dataAgora)}${itensFaltando.length ? ` com ${itensFaltando.length} ${itensFaltando.length === 1 ? 'item pendente' : 'itens pendentes'}` : ''}`, dataAgora);

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            itens_separados: itensSeparados.length,
            itens_pendentes: itensFaltando.length,
            lotes: reservaLotes.lotes,
            avisos: reservaLotes.avisos,
            message: idCaixaFinalizar && idCaixaFinalizar > 0
                ? `${(paramsEmpresa && paramsEmpresa.nomenclatura_caixa) || 'Caixa'} enviado para aguardando conferência.`
                : 'Separação encerrada.'
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao encerrar separação pelo app:", erro);
        throw erro;
    }
};

module.exports.salvarProgressoSeparacaoApp = async function (dados, usuarioId) {
    const t = await database.transaction();
    try {
        const orcamentoId = parseInt(helper.verificarDecodificarPk(dados.orcamento_id), 10);
        const idUsuario = parseInt(usuarioId || dados.usuario_id || 0, 10);
        let caixaId = dados.caixa_id ? parseInt(helper.verificarDecodificarPk(dados.caixa_id), 10) : null;
        const itens = Array.isArray(dados.itens) ? dados.itens : [];

        if (isNaN(orcamentoId) || orcamentoId <= 0) {
            throw new Error("Identificador do pedido inválido.");
        }
        if (caixaId && !separacaoComCarrinho(await parametrosDoPedido(orcamentoId, t))) caixaId = null;

        const dataAgora = new Date();

        for (const item of itens) {
            const proOrcaId = parseInt(helper.verificarDecodificarPk(item.pro_orca_id), 10);
            const qtdSeparada = parseFloat(item.quantidade_separada) || 0;

            const registro = await MovimentoProOrca.findOne({
                where: { orcamento_id: orcamentoId, pro_orca_id: proOrcaId },
                transaction: t
            });

            if (registro) {
                await registro.update({
                    qtde_separada: qtdSeparada,
                    qtde_separada_efetiva: qtdSeparada,
                    separacao_usuario_id: idUsuario,
                    caixa_id: caixaId || registro.caixa_id,
                    origem: 'APLICATIVO',
                    data_registro: dataAgora
                }, { transaction: t });
            } else {
                await MovimentoProOrca.create({
                    pro_orca_id: proOrcaId,
                    orcamento_id: orcamentoId,
                    separacao_usuario_id: idUsuario,
                    faturamento_usuario_id: 0,
                    sequencia: 1,
                    sequencia_pro_orca: 0,
                    qtde_separada: qtdSeparada,
                    qtde_separada_efetiva: qtdSeparada,
                    nota_id: 0,
                    contato_id: '',
                    caixa_id: caixaId,
                    data_inicio_separacao: dataAgora,
                    origem: 'APLICATIVO',
                    situacao: 'A',
                    data_registro: dataAgora
                }, { transaction: t });
            }
        }

        await t.commit();
        return {
            success: true,
            orcamento_id: orcamentoId,
            total_itens_atualizados: itens.length,
            message: "Progresso da separação salvo com sucesso."
        };
    } catch (erro) {
        await t.rollback();
        console.error("Erro ao salvar progresso da separação no app:", erro);
        throw erro;
    }
};

module.exports.obterSeparacaoEmAndamentoUsuario = async function (usuarioId, empresaId) {
    try {
        const idUsuario = parseInt(usuarioId, 10);
        if (!idUsuario || idUsuario <= 0) {
            return { em_andamento: false };
        }

        const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
        const Pedido = require('../../models/vendas/pedido');

        // 1. Busca primeiro se há carrinho em uso por este operador vinculado a um pedido
        const whereCaixa = {
            usuario_atual_id: idUsuario,
            situacao: { [Op.in]: ['U', 'EM_USO'] },
            ativo: 'S'
        };
        if (empresaId) {
            whereCaixa.empresa_id = parseInt(helper.verificarDecodificarPk(empresaId), 10);
        }

        const caixaEmUso = await CaixaCarrinho.findOne({
            where: whereCaixa,
            order: [['data_vinculo', 'DESC'], ['id', 'DESC']]
        });

        // Se o operador não possui carrinho em uso ou o carrinho não tem pedido vinculado, não há separação em andamento
        if (!caixaEmUso || !caixaEmUso.pedido_atual_id) {
            return { em_andamento: false };
        }

        const pedidoId = caixaEmUso.pedido_atual_id;

        let dadosPedido = null;
        try {
            const PedidoService = require('./pedidos');
            dadosPedido = await PedidoService.details({ codigo: pedidoId, supervisor: 'S' });
        } catch (eDet) {
            console.warn("Aviso ao carregar detalhes completos do pedido:", eDet.message || eDet);
        }

        if (!dadosPedido) {
            const pedido = await Pedido.findOne({
                where: { codigo: pedidoId }
            });

            if (!pedido) {
                return { em_andamento: false };
            }

            dadosPedido = pedido.dataValues;
        }

        dadosPedido.codigo_encoded = helper.verificarCodificarPk(pedidoId);

        return {
            em_andamento: true,
            orcamento_id: pedidoId,
            caixa: caixaEmUso ? caixaEmUso.dataValues : null,
            pedido: dadosPedido
        };
    } catch (erro) {
        console.error("Erro ao obter separação em andamento do usuário:", erro);
        throw erro;
    }
};


