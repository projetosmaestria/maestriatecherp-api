const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Movinterno = require('../../models/ppcp/movinterno');
const ProdMovint = require('../../models/ppcp/prod_movint');
const helper = require('../../utils/helper.util');
const dbPrincipal = require('../../databases/sq_principal');
const dbProducao = require('../../databases/sq_producao');
const dbPublico = require('../../databases/sq_publico');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const { ErroEstoque } = require('../../services/estoque/erro');

/**
 * Controller responsável pela Movimentação Interna (movinterno e prod_movint) no PPCP.
 */

// Lista movimentações internas com filtros e paginação
module.exports.index = async function (req, res) {
    try {
        const offset = req.query.offset !== undefined ? parseInt(req.query.offset) : 0;
        const limit = req.query.limit !== undefined ? parseInt(req.query.limit) : 100;
        let campo = "codigo";
        let ordem = "desc";

        if (req.query.ordem !== undefined) {
            try {
                const req_ordem = JSON.parse(req.query.ordem);
                if (req_ordem[0] && req_ordem[0].campo !== undefined) {
                    campo = req_ordem[0].campo;
                }
                if (req_ordem[0] && req_ordem[0].ordem !== undefined) {
                    ordem = req_ordem[0].ordem;
                }
            } catch (e) {}
        }

        const where = [];

        if (req.query.texto !== undefined && req.query.texto !== '') {
            const decTexto = helper.verificarDecodificarPk(req.query.texto);
            where.push({
                [Op.or]: [
                    { codigo: { [Op.like]: `%${decTexto}%` } },
                    { historico: { [Op.like]: `%${req.query.texto}%` } }
                ]
            });
        }

        if (req.query.situacao !== undefined && req.query.situacao !== '') {
            where.push({ situacao: req.query.situacao });
        }

        if (req.query.tipo_mov !== undefined && req.query.tipo_mov !== '') {
            where.push({ tipo_mov: req.query.tipo_mov });
        }

        if (req.query.origem !== undefined && req.query.origem !== '') {
            where.push({ origem: parseInt(req.query.origem) });
        }

        if (req.query.destino !== undefined && req.query.destino !== '') {
            where.push({ destino: parseInt(req.query.destino) });
        }

        if (req.query.producao_id !== undefined && req.query.producao_id !== '') {
            where.push({ producao_id: parseInt(req.query.producao_id) });
        }

        if (req.query.pedido_id !== undefined && req.query.pedido_id !== '') {
            where.push({ pedido_id: parseInt(req.query.pedido_id) });
        }

        const whereFinal = where.length > 0 ? { [Op.and]: where } : {};
        const total = await Movinterno.count({ where: whereFinal });

        const queryOptions = {
            where: whereFinal,
            order: [[campo, ordem]],
            include: [{ model: ProdMovint, as: 'itens', required: false }]
        };

        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }

        const data = await Movinterno.findAll(queryOptions);

        res.json({
            success: true,
            total: total,
            data: data
        });
    } catch (err) {
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao listar movimentações internas:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao consultar movimentações internas.',
            error: err.message
        });
    }
};

// Consulta uma movimentação interna específica por ID com seus itens
module.exports.read = async function (req, res) {
    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const item = await Movinterno.findOne({
            where: { codigo: id },
            include: [{ model: ProdMovint, as: 'itens', required: false }]
        });

        if (!item) {
            return res.status(404).json({
                success: false,
                message: `Movimentação interna ${req.params.id} não encontrada.`
            });
        }

        res.json({
            success: true,
            data: item
        });
    } catch (err) {
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao buscar movimentação interna:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao buscar movimentação interna.',
            error: err.message
        });
    }
};

// Cria uma movimentação interna genérica
module.exports.create = async function (req, res) {
    try {
        const body = { ...req.body };

        // Define requerente como o usuário logado caso não informado
        if (!body.requerente && req.userId) {
            body.requerente = req.userId;
        }

        // Garante data de movimentação
        if (!body.data_mov) {
            body.data_mov = new Date().toISOString().slice(0, 10);
        }

        // Produto com lote/série: o desktop efetua pelos lotes de lotes_series_movint, que a web ainda não grava
        if (Array.isArray(body.itens)) {
            await lotesConsultas.recusarSeControla(body.itens.map((it) => it && (it.produto_id || it.produto)), 'a requisição/transferência');
        }

        // Nasce aberta: efetuar (que movimenta o estoque) é feito no SAX desktop
        body.situacao = 'A';
        delete body.data_efetuacao;
        const novoMov = await Movinterno.create(body);
        const movCodigo = helper.verificarDecodificarPk(novoMov.codigo);

        // Se houver itens associados, insere em prod_movint
        if (body.itens && Array.isArray(body.itens) && body.itens.length > 0) {
            const bulkItens = body.itens.map((it, idx) => ({
                codigo: movCodigo,
                item: idx + 1,
                produto: parseInt(it.produto_id || it.produto),
                quantidade: parseFloat(it.quantidade || 0),
                custo: parseFloat(it.custo || 0),
                unidade: String(it.unidade || 'UN').substring(0, 5),
                tipo_mov: body.tipo_mov || 'T',
                sincronizado: 0,
                ordem_producao_id: body.producao_id || null
            }));

            await ProdMovint.bulkCreate(bulkItens);
        }

        res.json({
            success: true,
            codigo: movCodigo,
            data: novoMov,
            message: `Movimentação interna #${movCodigo} gravada com sucesso!`
        });
    } catch (err) {
        if (err instanceof ErroEstoque) return res.status(err.status).json({ success: false, message: err.message, problemas: err.problemas });
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao criar movimentação interna:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao criar movimentação interna.',
            error: err.message
        });
    }
};

// Atualiza uma movimentação interna
module.exports.update = async function (req, res) {
    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const found = await Movinterno.findOne({ where: { codigo: id } });

        if (!found) {
            return res.status(404).json({
                success: false,
                message: `Movimentação interna ${req.params.id} não encontrada.`
            });
        }

        // Efetuar (SITUACAO 'E') movimenta o estoque e é feito no SAX desktop (Requisições e transferências > Efetuar):
        // esta rota não muda a situação, a data de efetuação nem o responsável
        const dados = { ...req.body };
        const proibidos = ['situacao', 'data_efetuacao', 'responsavel'].filter((c) => dados[c] !== undefined && String(dados[c]) !== String(found[c] ?? ''));
        if (proibidos.length) {
            return res.status(422).json({ success: false, message: 'A situação da movimentação interna não é alterada pelo SAX Web: efetue ou cancele pelo SAX desktop (Requisições e transferências entre setores), que movimenta o estoque.', campos: proibidos });
        }
        ['situacao', 'data_efetuacao', 'responsavel', 'codigo'].forEach((c) => delete dados[c]);
        if (found.situacao === 'E') {
            return res.status(409).json({ success: false, message: `A movimentação interna ${req.params.id} já foi efetuada (o estoque já foi movimentado) e não pode ser alterada.` });
        }

        await found.update(dados);

        res.json({
            success: true,
            message: `Movimentação interna ${req.params.id} atualizada com sucesso!`
        });
    } catch (err) {
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao atualizar movimentação interna:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao atualizar movimentação interna.',
            error: err.message
        });
    }
};

// Remove uma movimentação interna e seus itens
module.exports.delete = async function (req, res) {
    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const atual = await Movinterno.findOne({ where: { codigo: id } });
        if (atual && atual.situacao === 'E') {
            return res.status(409).json({ success: false, message: `A movimentação interna ${req.params.id} já foi efetuada (o estoque já foi movimentado) e não pode ser excluída.` });
        }

        await ProdMovint.destroy({ where: { codigo: id } });
        const deleted = await Movinterno.destroy({ where: { codigo: id } });

        if (deleted) {
            res.json({
                success: true,
                message: `Movimentação interna ${req.params.id} excluída com sucesso!`
            });
        } else {
            res.status(404).json({
                success: false,
                message: `Movimentação interna ${req.params.id} não encontrada.`
            });
        }
    } catch (err) {
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao remover movimentação interna:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao remover movimentação interna.',
            error: err.message
        });
    }
};

/**
 * Cria a solicitação de transferência / pendência de movimentação interna (tabela movinterno + prod_movint)
 * originada do Painel de Operações da Produção.
 */
module.exports.transferencia = async function (req, res) {
    try {
        const {
            opId,
            origemSetorId,
            origem,
            destinoSetorId,
            destino,
            itens,
            historico: customHistorico
        } = req.body;

        const codOrigem = parseInt(origemSetorId || origem);
        const codDestino = parseInt(destinoSetorId || destino);

        if (!codOrigem || !codDestino) {
            return res.status(400).json({
                success: false,
                message: 'Setor de origem e setor de destino são obrigatórios.'
            });
        }

        if (codOrigem === codDestino) {
            return res.status(400).json({
                success: false,
                message: 'O setor de origem e o de destino não podem ser iguais.'
            });
        }

        if (!itens || !Array.isArray(itens) || itens.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Nenhum item selecionado para transferência.'
            });
        }

        const itensValidos = itens.filter(it => it && (it.produto_id || it.produto) && parseFloat(it.quantidade) > 0);
        if (itensValidos.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Todos os itens selecionados possuem quantidade zerada ou inválida.'
            });
        }

        // Produto com lote/série: o desktop efetua pelos lotes de lotes_series_movint, que a web ainda não grava
        await lotesConsultas.recusarSeControla(itensValidos.map((it) => it.produto_id || it.produto), 'a transferência entre setores');

        // 1. Identifica dados da Ordem de Produção e Pedido
        let producaoId = parseInt(req.body.producao_id || 0);
        let pedidoId = parseInt(req.body.pedido_id || 0);
        let opDescricao = '';
        let codProducaoFormatado = '';
        let produtoPaiCodigo = 0;
        let produtoPaiDescricao = '';
        let produtoPaiReferencia = '';

        if (opId) {
            const decOpId = helper.verificarDecodificarPk(opId);
            if (decOpId) {
                const [opsRows] = await dbProducao.query(
                    `SELECT op.ID, op.PRODUCAO, op.COD_BARRAS, op.OPERACAO, op.DESCRICAO AS OP_DESCRICAO,
                            p.COD_PRODUCAO, p.PRODUTO, p.QUANTIDADE AS OP_QUANTIDADE
                     FROM operacao_producao op
                     LEFT JOIN producoes p ON p.CODIGO = op.PRODUCAO
                     WHERE op.ID = ?
                     LIMIT 1;`,
                    { replacements: [decOpId] }
                );

                if (opsRows && opsRows.length > 0) {
                    const row = opsRows[0];
                    if (!producaoId && row.PRODUCAO) {
                        producaoId = row.PRODUCAO;
                    }
                    codProducaoFormatado = row.COD_PRODUCAO || String(row.PRODUCAO || '');
                    opDescricao = row.OP_DESCRICAO || '';
                    produtoPaiCodigo = row.PRODUTO || 0;
                }
            }
        } else if (producaoId) {
            const [pRows] = await dbProducao.query(
                `SELECT CODIGO, COD_PRODUCAO, PRODUTO, QUANTIDADE FROM producoes WHERE CODIGO = ? LIMIT 1;`,
                { replacements: [producaoId] }
            );
            if (pRows && pRows.length > 0) {
                codProducaoFormatado = pRows[0].COD_PRODUCAO || String(pRows[0].CODIGO);
                produtoPaiCodigo = pRows[0].PRODUTO || 0;
            }
        }

        // Busca o código do pedido associado à ordem de produção na tabela ped_prod
        if (!pedidoId && producaoId) {
            try {
                const [pedProdRows] = await dbProducao.query(
                    `SELECT PEDIDO FROM ped_prod WHERE PRODUCAO = ? AND PEDIDO IS NOT NULL AND PEDIDO > 0 LIMIT 1;`,
                    { replacements: [producaoId] }
                );
                if (pedProdRows && pedProdRows.length > 0) {
                    pedidoId = parseInt(pedProdRows[0].PEDIDO) || 0;
                }
            } catch (ePedProd) {
                console.warn('[MOVI_INTERNO CONTROLLER] Aviso ao buscar pedido em ped_prod:', ePedProd.message);
            }
        }

        // Busca dados do produto principal da produção para compor o histórico
        if (produtoPaiCodigo) {
            try {
                const [prodPaiRows] = await dbPublico.query(
                    `SELECT CODIGO, DESCRICAO, num_original FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
                    { replacements: [produtoPaiCodigo] }
                );
                if (prodPaiRows && prodPaiRows.length > 0) {
                    produtoPaiDescricao = prodPaiRows[0].DESCRICAO || '';
                    produtoPaiReferencia = prodPaiRows[0].num_original || '';
                }
            } catch (eProdPai) {}
        }

        // 2. Monta o histórico padrão
        let historico = customHistorico;
        if (!historico || historico.trim() === '') {
            const opLabel = codProducaoFormatado || (producaoId ? String(producaoId) : '-');
            const prodLabel = produtoPaiCodigo
                ? `${produtoPaiCodigo}/${produtoPaiReferencia || produtoPaiCodigo}/${produtoPaiDescricao || opDescricao || 'Produto'}`
                : (opDescricao || 'Insumos de Produção');
            historico = `Ordem de Produção: ${opLabel} - Produto: ${prodLabel}`.substring(0, 1000);
        }

        // 3. Identifica requerente válido (FK para homologacao_publico.cad_vend)
        let requerenteId = 1;
        if (req.userId) {
            try {
                const [userRows] = await dbPublico.query(
                    `SELECT CODIGO FROM cad_vend WHERE CODIGO = ? LIMIT 1;`,
                    { replacements: [req.userId] }
                );
                if (userRows && userRows.length > 0) {
                    requerenteId = req.userId;
                }
            } catch (eUser) {}
        }

        const dataAtual = new Date().toISOString().slice(0, 10);

        // 4. Insere o registro na tabela movinterno com os dados exatos solicitados:
        // data_mov: data atual
        // requerente: código do usuário logado
        // data_efetuacao: '0000-00-00'
        // responsavel: 0
        // centro_custo: 0
        // origem: código do setor de origem
        // destino: código do setor de destino
        // situacao: 'A'
        // tipo_mov: 'T'
        // sincronizado: 0
        // pedido_id: código do pedido da ordem de produção
        // producao_id: código da ordem de produção
        // data_aguardando: '0000-00-00'
        const [resMov] = await dbPrincipal.query(
            `INSERT INTO movinterno (
                DATA_MOV,
                REQUERENTE,
                DATA_EFETUACAO,
                RESPONSAVEL,
                CENTRO_CUSTO,
                ORIGEM,
                DESTINO,
                HISTORICO,
                SITUACAO,
                TIPO_MOV,
                SINCRONIZADO,
                PEDIDO_ID,
                PRODUCAO_ID,
                DATA_AGUARDANDO
            ) VALUES (
                ?,
                ?,
                '0000-00-00',
                0,
                0,
                ?,
                ?,
                ?,
                'A',
                'T',
                0,
                ?,
                ?,
                '0000-00-00'
            );`,
            {
                replacements: [
                    dataAtual,
                    requerenteId,
                    codOrigem,
                    codDestino,
                    historico,
                    pedidoId,
                    producaoId
                ]
            }
        );

        const movinternoId = resMov.insertId || (typeof resMov === 'number' ? resMov : 0);

        if (!movinternoId) {
            throw new Error('Falha ao obter o identificador da movimentação interna criada.');
        }

        // 5. Busca custos médios dos produtos selecionados
        const prodIds = [...new Set(itensValidos.map(it => parseInt(it.produto_id || it.produto)).filter(Boolean))];
        let custosMap = {};
        if (prodIds.length > 0) {
            try {
                const [prodsData] = await dbPublico.query(
                    `SELECT CODIGO, CUSTO_MEDIO FROM cad_prod WHERE CODIGO IN (?);`,
                    { replacements: [prodIds] }
                );
                (prodsData || []).forEach(p => {
                    custosMap[p.CODIGO] = parseFloat(p.CUSTO_MEDIO) || 0;
                });
            } catch (eCusto) {}
        }

        // 6. Insere os itens na tabela prod_movint
        for (let i = 0; i < itensValidos.length; i++) {
            const it = itensValidos[i];
            const pId = parseInt(it.produto_id || it.produto);
            const qtd = parseFloat(it.quantidade);
            const unid = String(it.unidade || 'UN').trim().substring(0, 5);
            const custo = it.custo !== undefined ? parseFloat(it.custo) : (custosMap[pId] || 0);

            await dbPrincipal.query(
                `INSERT INTO prod_movint (
                    CODIGO,
                    ITEM,
                    PRODUTO,
                    QUANTIDADE,
                    CUSTO,
                    UNIDADE,
                    TIPO_MOV,
                    SINCRONIZADO,
                    ORDEM_PRODUCAO_ID
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, 'T', 0, ?
                );`,
                {
                    replacements: [
                        movinternoId,
                        i + 1,
                        pId,
                        qtd,
                        custo,
                        unid,
                        producaoId
                    ]
                }
            );
        }

        res.json({
            success: true,
            codigo: movinternoId,
            movinterno_id: movinternoId,
            pedido_id: pedidoId,
            producao_id: producaoId,
            message: `Solicitação de transferência #${movinternoId} gravada com sucesso com ${itensValidos.length} item(ns)!`
        });
    } catch (err) {
        if (err instanceof ErroEstoque) return res.status(err.status).json({ success: false, message: err.message, problemas: err.problemas });
        console.error('[MOVI_INTERNO CONTROLLER] Erro ao gravar transferência / pendência:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao gravar transferência em movinterno.',
            error: err.message
        });
    }
};
