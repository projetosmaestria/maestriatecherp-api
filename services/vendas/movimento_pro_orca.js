const { Op } = require('sequelize');
const database = require('../../databases/sq_principal');
const MovimentoProOrca = require('../../models/vendas/movimento_pro_orca');
const MovimentoProOrcaHist = require('../../models/vendas/movimento_pro_orca_hist');
const PedidoItem = require('../../models/vendas/pedido_item');
const Pedido = require('../../models/vendas/pedido');
const Colaborador = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');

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
        const prefix = process.env.DB_PREFIX || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        let whereClause = "WHERE 1=1";
        const replacements = {};

        if (params && params.situacao) {
            whereClause += " AND m.SITUACAO = :situacao";
            replacements.situacao = params.situacao;
        }

        if (params && params.orcamento_id) {
            whereClause += " AND m.ORCAMENTO_ID = :orcamento_id";
            replacements.orcamento_id = parseInt(helper.verificarDecodificarPk(params.orcamento_id), 10);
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
                c.CODIGO AS cliente_codigo,
                c.NOME AS cliente_nome,
                v.NOME AS vendedor_nome
            FROM movimento_pro_orca m
            LEFT JOIN cad_orca p ON p.CODIGO = m.ORCAMENTO_ID
            LEFT JOIN ${dbPublico}.cad_clie c ON c.CODIGO = p.CLIENTE
            LEFT JOIN ${dbPublico}.cad_vend v ON v.CODIGO = p.VENDEDOR
            ${whereClause}
            GROUP BY m.ORCAMENTO_ID, m.SEQUENCIA, m.CONTATO_ID, p.ID_INTERNA, p.DATA_CADASTRO, c.CODIGO, c.NOME, v.NOME
            ORDER BY m.ORCAMENTO_ID DESC, m.SEQUENCIA ASC
        `;

        const [resultados] = await database.query(sql, { replacements });

        const dadosFormatados = resultados.map(r => ({
            ...r,
            orcamento_id_encoded: helper.verificarCodificarPk(r.orcamento_id),
            cliente_codigo_encoded: r.cliente_codigo ? helper.verificarCodificarPk(r.cliente_codigo) : null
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
        const prefix = process.env.DB_PREFIX || 'homologacao';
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
        const prefix = process.env.DB_PREFIX || 'homologacao';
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

