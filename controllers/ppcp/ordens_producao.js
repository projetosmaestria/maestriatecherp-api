const { Op } = require('sequelize');
const OrdensProducao = require('../../models/ppcp/ordens_producao');
const Produto = require('../../models/compra/produto');
const Pedido = require('../../models/vendas/pedido');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const visibilidade = require('../../utils/visibilidade_producao');

// OP que o usuário não pode ver (empresa não liberada ou, sem 400.12, de outro usuário) responde 404
const naoEncontrada = (res, id) => res.status(404).json({ success: false, message: `Ordem de produção ${id} não encontrada.` });

// Lista as ordens de produção com filtros de projeto, filial e datas
module.exports.index = async function (req, res) {
    try {
        let offset = typeof req.query.offset === 'undefined' ? 0 : parseInt(req.query.offset);
        let limit = typeof req.query.limit === 'undefined' ? 100 : parseInt(req.query.limit);

        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            let req_ordem = JSON.parse(req.query.ordem);
            if (typeof req_ordem[0].campo !== 'undefined') {
                campo = req_ordem[0].campo;
            }
            if (typeof req_ordem[0].ordem !== 'undefined') {
                ordem = req_ordem[0].ordem;
            }
        }

        // Empresas liberadas e, sem a 400.12 (Visualiza todas as produções), só as OPs do próprio usuário
        let where = [await filiais.where(req, 'filial')];
        if (!(await helper.verificarPermissao('400.12', req.userId))) {
            where.push({ producao_usuario_id: Number(req.userId) || 0 });
        }

        // Filtro por Filial (Decodifica caso venha em hash)
        if (req.query.filial && req.query.filial !== '') {
            const filialId = helper.verificarDecodificarPk(req.query.filial);
            where.push({ filial: filialId });
        }

        // Filtro por Projeto (cruzando OPs vinculadas a pedidos do projeto)
        const projetoQuery = req.query.projeto || req.query.id_projeto;
        if (projetoQuery && projetoQuery !== '') {
            const projetoId = helper.verificarDecodificarPk(projetoQuery);
            
            // 1. Busca os pedidos pertencentes ao projeto
            const pedidos = await Pedido.findAll({
                where: { id_projeto: projetoId },
                attributes: ['codigo'],
                raw: true
            });

            if (!pedidos || pedidos.length === 0) {
                return res.json({ "data": [] });
            }

            const pedidoIds = pedidos.map(p => p.codigo);

            // 2. Busca na tabela ped_prod as produções associadas aos pedidos
            const [pedProds] = await dbProducao.query(
                'SELECT DISTINCT PRODUCAO FROM ped_prod WHERE PEDIDO IN (?)',
                { replacements: [pedidoIds] }
            );

            if (!pedProds || pedProds.length === 0) {
                return res.json({ "data": [] });
            }

            const producaoIds = pedProds.map(pp => pp.PRODUCAO);
            
            // Filtra as OPs pelos códigos encontrados
            where.push({ codigo: { [Op.in]: producaoIds } });
        }

        // Filtro por período de data (coluna INICIO da tabela producoes)
        if (req.query.data_inicial && req.query.data_inicial !== '') {
            where.push({ inicio: { [Op.gte]: req.query.data_inicial } });
        }
        if (req.query.data_final && req.query.data_final !== '') {
            where.push({ inicio: { [Op.lte]: req.query.data_final + ' 23:59:59' } });
        }

        let ordens = null;
        if (limit === -1) {
            ordens = await OrdensProducao.findAll({ where: where, order: [[campo, ordem]] });
        } else {
            ordens = await OrdensProducao.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });
        }

        if (ordens && ordens.length > 0) {
            // Busca dados dos produtos em lote de forma otimizada (cruzamento cross-database em memória)
            const produtoIds = [...new Set(ordens.map(o => o.getDataValue('produto')))];
            const produtos = await Produto.findAll({
                where: { codigo: { [Op.in]: produtoIds } },
                attributes: ['codigo', 'descricao'],
                raw: true
            });

            // Mapeia descrição do produto usando o ID original numérico
            const produtosMap = {};
            produtos.forEach(p => {
                produtosMap[p.codigo] = p.descricao;
            });

            // Busca as operações para as ordens de produção listadas
            const producaoIds = ordens.map(o => o.getDataValue('codigo'));
            const [operacoes] = await dbProducao.query(
                'SELECT ID, COD_BARRAS, SEQUENCIA, DESCRICAO, SITUACAO, PRODUCAO FROM operacao_producao WHERE PRODUCAO IN (?) ORDER BY SEQUENCIA ASC',
                { replacements: [producaoIds] }
            );

            // Agrupa as operações por ordem de produção (PRODUCAO)
            const operacoesMap = {};
            producaoIds.forEach(id => {
                operacoesMap[id] = [];
            });
            if (operacoes && operacoes.length > 0) {
                operacoes.forEach(op => {
                    if (operacoesMap[op.PRODUCAO]) {
                        operacoesMap[op.PRODUCAO].push({
                            id: helper.verificarCodificarPk(op.ID),
                            codigo_original: op.ID,
                            cod_barras: op.COD_BARRAS,
                            sequencia: op.SEQUENCIA,
                            descricao: op.DESCRICAO,
                            situacao: op.SITUACAO
                        });
                    }
                });
            }

            const dataResponse = ordens.map(o => {
                const item = o.toJSON();
                const idNum = o.getDataValue('codigo');
                
                // Associa a descrição correspondente do produto
                item.produto_descricao = produtosMap[o.getDataValue('produto')] || 'Produto não cadastrado';
                item.codigo_original = idNum;

                // Associa as operações correspondentes
                const ops = operacoesMap[idNum] || [];
                item.operacoes = ops;

                // Calcula o progresso baseado na quantidade de operações finalizadas
                const totalOps = ops.length;
                let progresso = 0;
                if (totalOps > 0) {
                    const finalizadas = ops.filter(op => {
                        const sit = String(op.situacao).toUpperCase().trim();
                        return sit === 'FINALIZADA' || sit === 'FINALIZADO' || sit === 'CONCLUÍDA' || sit === 'CONCLUIDA' || sit === 'CONCLUIDO';
                    }).length;
                    progresso = Math.round((finalizadas / totalOps) * 100);
                }
                item.progresso = progresso;

                return item;
            });

            return res.json({ "data": dataResponse });
        }

        res.json({ "data": [] });

    } catch (err) {
        console.error('[ORDENS PRODUCAO CONTROLLER] Erro ao listar ordens:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar ordens de produção.', error: err.message });
    }
};

// Detalha uma ordem de produção específica pelo ID
module.exports.read = async function (req, res) {
    try {
        const idDecodificado = helper.verificarDecodificarPk(req.params.id);
        if (!(await visibilidade.liberada(req, idDecodificado, { proprias: true }))) return naoEncontrada(res, req.params.id);
        const ordem = await OrdensProducao.findOne({
            where: { codigo: idDecodificado }
        });

        if (ordem) {
            const idNum = ordem.getDataValue('codigo');
            const produtoInfo = await Produto.findOne({
                where: { codigo: ordem.getDataValue('produto') },
                attributes: ['codigo', 'descricao'],
                raw: true
            });

            // Busca as operações da ordem de produção específica
            const [operacoes] = await dbProducao.query(
                'SELECT ID, COD_BARRAS, SEQUENCIA, DESCRICAO, SITUACAO, PRODUCAO FROM operacao_producao WHERE PRODUCAO = ? ORDER BY SEQUENCIA ASC',
                { replacements: [idNum] }
            );

            const opsMapped = (operacoes || []).map(op => {
                return {
                    id: helper.verificarCodificarPk(op.ID),
                    codigo_original: op.ID,
                    cod_barras: op.COD_BARRAS,
                    sequencia: op.SEQUENCIA,
                    descricao: op.DESCRICAO,
                    situacao: op.SITUACAO
                };
            });
            
            const item = ordem.toJSON();
            item.produto_descricao = produtoInfo ? produtoInfo.descricao : 'Produto não cadastrado';
            item.codigo_original = idNum;
            item.operacoes = opsMapped;

            // Calcula o progresso baseado na quantidade de operações finalizadas
            const totalOps = opsMapped.length;
            let progresso = 0;
            if (totalOps > 0) {
                const finalizadas = opsMapped.filter(op => {
                    const sit = String(op.situacao).toUpperCase().trim();
                    return sit === 'FINALIZADA' || sit === 'FINALIZADO' || sit === 'CONCLUÍDA' || sit === 'CONCLUIDA' || sit === 'CONCLUIDO';
                }).length;
                progresso = Math.round((finalizadas / totalOps) * 100);
            }
            item.progresso = progresso;

            return res.json(item);
        }

        res.status(404).json({ message: 'Ordem de produção não encontrada.' });
    } catch (err) {
        res.status(500).json({ message: 'Erro ao buscar ordem de produção.', error: err.message });
    }
};

// Cria uma nova ordem de produção
module.exports.create = async function (req, res) {
    try {
        if (req.body.produto) {
            req.body.produto = helper.verificarDecodificarPk(req.body.produto);
        }
        if (req.body.filial) {
            req.body.filial = helper.verificarDecodificarPk(req.body.filial);
        }
        if (!(await filiais.liberada(req, req.body.filial))) {
            return res.status(403).json({ success: false, message: 'Esta empresa não está liberada para você (Parâmetros &gt; Colaboradores &gt; Liberação de filial).' });
        }
        req.body.producao_usuario_id = Number(req.userId) || 0;
        const novaOrdem = await OrdensProducao.create(req.body);
        res.json(novaOrdem);
    } catch (err) {
        res.status(500).json({ message: 'Erro ao criar ordem de produção.', error: err.message });
    }
};

// Atualiza dados de uma ordem de produção existente
module.exports.update = async function (req, res) {
    try {
        const idDecodificado = helper.verificarDecodificarPk(req.params.id);
        if (!(await visibilidade.liberada(req, idDecodificado, { proprias: true }))) return naoEncontrada(res, req.params.id);
        const ordem = await OrdensProducao.findOne({ where: { codigo: idDecodificado } });
        if (!ordem) {
            return res.status(404).json({ message: `Ordem de produção ${req.params.id} não encontrada.` });
        }

        if (req.body.produto) {
            req.body.produto = helper.verificarDecodificarPk(req.body.produto);
        }
        if (req.body.filial) {
            req.body.filial = helper.verificarDecodificarPk(req.body.filial);
            if (!(await filiais.liberada(req, req.body.filial))) {
                return res.status(403).json({ success: false, message: 'Esta empresa não está liberada para você (Parâmetros &gt; Colaboradores &gt; Liberação de filial).' });
            }
        }
        delete req.body.producao_usuario_id;

        await ordem.update(req.body);
        res.json({ message: `Ordem de produção ${req.params.id} atualizada com sucesso.` });
    } catch (err) {
        res.status(500).json({ message: 'Erro ao atualizar ordem de produção.', error: err.message });
    }
};

// A exclusão (DELETE /ordens_producao/:ids) fica em ordens_producao_acoes.js: confere o uso (apontamentos, movimento,
// separação), exige o motivo e apaga a OP com os dependentes numa transação, como o desktop.
// ===================================================================================
// Encerramento: porte do "Encerrar" da consulta de ordens de produção do desktop (ajuste de empenho, entrada do
// produto acabado, custo médio, baixa dos componentes no setor de cada um, finalização das operações), numa
// transação única — ver ordens_producao_encerramento.js. Usado pela rota POST /ordens_producao/:id/encerrar e pela
// cascata do apontamento (FATURAR_ENCERRAR_FINALIZAR_OP, controllers/ppcp/apontamento.js).
// ===================================================================================
const encerramento = require('./ordens_producao_encerramento');

// Mantém a assinatura usada pelo apontamento: encerrarProducaoCore(id, { req }) => { sucesso, status, mensagem, movimentosEstoque }.
// Sem a tela (cascata), usa o ajuste de empenho gravado e não altera o custo médio quando o parâmetro é "Perguntar".
async function encerrarProducaoCore(producaoId, opcoes = {}) {
    return encerramento.encerrar(producaoId, { automatico: true, ...opcoes });
}
module.exports.encerrarProducaoCore = encerrarProducaoCore;

// POST /ordens_producao/:id/encerrar (424.06 na rota)
module.exports.encerrar = encerramento.encerrarHttp;
