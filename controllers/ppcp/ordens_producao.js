const Op = require('sequelize').Op;
const OrdensProducao = require('../../models/ppcp/ordens_producao');
const Produto = require('../../models/compra/produto');
const Pedido = require('../../models/vendas/pedido');
const dbProducao = require('../../databases/sq_producao');
const dbPrincipal = require('../../databases/sq_principal');
const dbPublico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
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

// Remove uma ou mais ordens de produção
module.exports.delete = async function (req, res) {
    try {
        const id = req.params.id;
        let list_ids = [];

        id.split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });
        for (const codigo of list_ids) {
            if (!(await visibilidade.liberada(req, codigo, { proprias: true }))) return naoEncontrada(res, codigo);
        }

        const deletados = await OrdensProducao.destroy({ where: { codigo: { [Op.in]: list_ids } } });
        if (deletados > 0) {
            res.json({ message: `Ordem(ns) de produção ${id} removida(s) com sucesso.` });
        } else {
            res.status(404).json({ message: `Ordem(ns) de produção ${id} não encontrada(s).` });
        }
    } catch (err) {
        res.status(500).json({ message: 'Erro ao remover ordem de produção.', error: err.message });
    }
};

// ===================================================================================
// Encerramento de Produção - equivalente web de TCad_Producao.btnEncerrarClick (CadProducao.pas)
//
// Faz a baixa de estoque dos componentes (ajuste_empenho -> mvto_produtos + prod_setor),
// igual ao desktop, EXCETO as ~15 pendências de integração com marketplaces (Mercos, VTEX,
// Tray, Magento etc.) que o Delphi dispara dentro de AjustEstSetor - decisão explícita para
// não arriscar dessincronizar canais de venda ativos a partir desta rota nova. Fica como
// dívida técnica conhecida caso precisem dessas integrações aqui no futuro.
// ===================================================================================

async function buscarParametrosProducao() {
    const [rows] = await dbPrincipal.query(`SELECT CONTR_LOTE_SERIE, INDICE FROM parametros LIMIT 1;`);
    return rows && rows[0] ? rows[0] : {};
}

async function buscarSetorProducao() {
    const [rows] = await dbPrincipal.query(
        `SELECT CODIGO FROM setores WHERE PADRAO_PRODUCAO = 'X' AND ATIVO = 'S' LIMIT 1;`
    );
    return rows && rows[0] ? rows[0].CODIGO : 0;
}

// Replica balancoAberto (uFuncoesEstoque.pas): bloqueia se houver balanço de inventário em
// aberto para a marca/grupo/setor do produto principal da OP.
async function verificarBalancoAberto(marcaId, grupoId, setorId) {
    const [rows] = await dbPrincipal.query(
        `SELECT CODIGO FROM balancos WHERE SITUACAO = 'A'
         AND (MARCA = 0 OR MARCA = ?) AND (GRUPO = 0 OR GRUPO = ?) AND (SETOR = 0 OR SETOR = ?) LIMIT 1;`,
        { replacements: [marcaId || 0, grupoId || 0, setorId || 0] }
    );
    if (!rows || rows.length === 0) return null;
    return `Há um Balanço aberto para a Marca cód. ${marcaId}, Grupo cód. ${grupoId} e/ou Setor cód. ${setorId}: não é possível efetuar movimentações no Estoque.`;
}

// Replica balancoEncerrado: bloqueia movimentações retroativas ao encerramento do último balanço.
async function verificarBalancoEncerrado(dataHora, marcaId, grupoId, setorId) {
    const dataISO = dataHora.toISOString().slice(0, 10);
    const horaISO = dataHora.toTimeString().slice(0, 8);
    const [rows] = await dbPrincipal.query(
        `SELECT CODIGO FROM balancos WHERE SITUACAO IN ('E', 'R')
         AND (MARCA = 0 OR MARCA = ?) AND (GRUPO = 0 OR GRUPO = ?) AND (SETOR = 0 OR SETOR = ?)
         AND (DATA_ENCER > ? OR (DATA_ENCER = ? AND HORA_ENCER > ?)) LIMIT 1;`,
        { replacements: [marcaId || 0, grupoId || 0, setorId || 0, dataISO, dataISO, horaISO] }
    );
    if (!rows || rows.length === 0) return null;
    return `Não é possível efetuar movimentações de Estoque retroativas ao encerramento do último Balanço (Marca ${marcaId}, Grupo ${grupoId}, Setor ${setorId}).`;
}

// Replica AjustEstSetor (FuncoesProdutos.pas), somente o ajuste de saldo em prod_setor -
// sem as pendências de integração com marketplaces que o original dispara.
async function ajustEstSetorWeb(setor, produto, quantidade, entSai, fatorQtde) {
    if (!setor) {
        console.error(`[ENCERRAR PRODUCAO] Falha ao atualizar prod_setor: setor=0. produto=${produto}`);
        return;
    }

    const [rows] = await dbPrincipal.query(
        `SELECT S.ESTOQUE, S.ID_UNID_PROD, U.PADR_ENT, U.PADR_SAI, U.FATOR_QTDE, S.FATOR_QTDE AS FATOR_QTDE_PROD_SETOR
         FROM prod_setor S
         LEFT JOIN ${bancoEmpresa.prefixo()}_publico.unid_prod U ON U.CODIGO = S.ID_UNID_PROD
         WHERE S.SETOR = ? AND S.PRODUTO = ? AND S.LIG_COD_REFERENCIA = 0 LIMIT 1;`,
        { replacements: [setor, produto] }
    );
    const existente = rows && rows[0] ? rows[0] : null;

    let fatorQtdePadrao = existente ? (parseFloat(existente.FATOR_QTDE) || 0) : 0;
    if (!fatorQtdePadrao) fatorQtdePadrao = 1;

    let qtdePadrao;
    if (existente && fatorQtde !== fatorQtdePadrao) {
        if (fatorQtdePadrao === 1) {
            if (existente.PADR_SAI === 'N' && existente.PADR_ENT === 'S') {
                if (fatorQtde < 1 || entSai === 'S') {
                    qtdePadrao = quantidade * fatorQtde;
                } else {
                    qtdePadrao = quantidade / fatorQtde;
                }
            } else {
                qtdePadrao = quantidade;
            }
        } else {
            qtdePadrao = quantidade / fatorQtdePadrao;
        }
    } else {
        const fatorQtdeProdSetor = existente ? (parseFloat(existente.FATOR_QTDE_PROD_SETOR) || 0) : 0;
        let quantidadeDivisao = 1;
        if (fatorQtde !== fatorQtdePadrao && fatorQtdeProdSetor && (quantidade / fatorQtdeProdSetor) <= 1) {
            quantidadeDivisao = fatorQtdeProdSetor;
        }
        qtdePadrao = quantidadeDivisao ? quantidade / quantidadeDivisao : quantidade;
    }

    if (existente) {
        const operador = entSai === 'E' ? '+' : '-';
        await dbPrincipal.query(
            `UPDATE prod_setor SET ESTOQUE = ESTOQUE ${operador} ? WHERE SETOR = ? AND PRODUTO = ? AND LIG_COD_REFERENCIA = 0;`,
            { replacements: [qtdePadrao, setor, produto] }
        );
    } else {
        const estoqueInicial = entSai === 'E' ? qtdePadrao : -qtdePadrao;
        await dbPrincipal.query(
            `INSERT INTO prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, FATOR_QTDE, ESTOQUE, LOCAL_PRODUTO) VALUES (?, ?, 0, ?, ?, '');`,
            { replacements: [setor, produto, fatorQtdePadrao, estoqueInicial] }
        );
    }
}

// Replica LanctoEstoque (CadProducao.pas) para um componente do ajuste_empenho - grava até 5
// tipos de movimento em mvto_produtos (Produto Utilizado, Perdido, Substituído, Substituto,
// Perda-como-entrada - este último herda o produto substituto definido em PST, igual ao Delphi)
// e ajusta prod_setor via ajustEstSetorWeb quando a quantidade do movimento é > 0.
async function lancarEstoqueComponente(producaoId, itemMovimento, componente, setorProducao, parametros) {
    let produtoAtual = componente.PRODUTO;
    const movimentosGravados = [];

    const [prodRows] = await dbPublico.query(
        `SELECT CP.CODIGO, CP.CUSTO_MEDIO, CP.ULT_CUSTO, CP.INDEXADO,
                U.SIGLA, U.ITEM, U.FATOR_VAL, U.FATOR_QTDE
         FROM cad_prod CP
         LEFT JOIN unid_prod U ON (U.PRODUTO = CP.CODIGO AND ROUND(U.FATOR_VAL, 6) = 1 AND ROUND(U.FATOR_QTDE, 6) = 1)
         WHERE CP.CODIGO = ? LIMIT 1;`,
        { replacements: [produtoAtual] }
    );
    const infoProduto = prodRows && prodRows[0] ? prodRows[0] : null;

    let custoMedio = 0, ultCusto = 0, unidade = 'UND', itemUnid = 0, fatorVal = 1, fatorQtde = 1;
    if (infoProduto) {
        const indice = infoProduto.INDEXADO === 'S' ? (parseFloat(parametros.INDICE) || 1) : 1;
        custoMedio = (parseFloat(infoProduto.CUSTO_MEDIO) || 0) * indice;
        ultCusto = (parseFloat(infoProduto.ULT_CUSTO) || 0) * indice;
        unidade = infoProduto.SIGLA || 'UND';
        itemUnid = infoProduto.ITEM || 0;
        fatorVal = parseFloat(infoProduto.FATOR_VAL) || 1;
        fatorQtde = parseFloat(infoProduto.FATOR_QTDE) || 1;
    }

    const tiposMovimento = [
        { tipo: 'PU', entSai: 'S', valor: parseFloat(componente.UTILIZADO) || 0 },
        { tipo: 'PP', entSai: 'S', valor: parseFloat(componente.PERDIDO) || 0 },
        { tipo: 'PSD', entSai: 'E', valor: parseFloat(componente.SUBST) || 0 },
        { tipo: 'PST', entSai: 'S', valor: parseFloat(componente.QTDE_PROD) || 0, produtoAlvo: componente.PROD_SUBST },
        { tipo: 'PED', entSai: 'E', valor: parseFloat(componente.PERDIDO) || 0 }
    ];

    const hoje = new Date();
    const dataISO = hoje.toISOString().slice(0, 10);
    const horaISO = hoje.toTimeString().slice(0, 8);

    for (const mov of tiposMovimento) {
        if (mov.produtoAlvo !== undefined) {
            produtoAtual = mov.produtoAlvo;
        }
        if (mov.valor >= 0 && produtoAtual > 0) {
            await dbPrincipal.query(
                `INSERT INTO mvto_produtos (
                    CHAVE_MVTO, ITEM, TIPO, ENT_SAI, MOV_SALDO, PRODUTO, GRADE, UNIDADE, ITEM_UNID,
                    FATOR_VAL, FATOR_QTDE, QUANTIDADE, VALOR_UNITARIO, VALOR_DESCONTO, TOTAL,
                    ALIQ_ICMS, INCI_ICMS, DIFER, JUST_ICMS, JUST_SUBST, ALIQ_VAL_IPI, JUST_IPI,
                    DATA_MVTO, HORA_MVTO, PRECO_TABELA, TABELA, CUSTO_MEDIO, ULT_CUSTO, COD_TABELA,
                    SETOR, VEIO_PED, CFOP, CANCELADA
                ) VALUES (
                    ?, ?, ?, ?, 'N', ?, 0, ?, ?,
                    ?, ?, ?, 0, 0, 0,
                    0, 0, 0, '', '', 0, '',
                    ?, ?, 0, '', ?, ?, 0,
                    ?, 'N', '', 'N'
                );`,
                {
                    replacements: [
                        producaoId, itemMovimento, mov.tipo, mov.entSai, produtoAtual, unidade, itemUnid,
                        fatorVal, fatorQtde, mov.valor * fatorQtde,
                        dataISO, horaISO, custoMedio, ultCusto,
                        setorProducao
                    ]
                }
            );
            movimentosGravados.push({ tipo: mov.tipo, produto: produtoAtual, quantidade: mov.valor });

            if (mov.valor > 0) {
                await ajustEstSetorWeb(setorProducao, produtoAtual, mov.valor, mov.entSai, fatorQtde);
            }
        }
    }

    return movimentosGravados;
}

// Replica atualizarSituacaoLoteProducao (FuncoesPCP.pas): se todas as OPs de um lote de
// produção estiverem encerradas, marca o lote como ENCERRADO.
async function atualizarSituacaoLoteProducaoWeb(producaoId) {
    try {
        const [prodRows] = await dbProducao.query(`SELECT LOTE_PRODUCAO FROM producoes WHERE CODIGO = ?;`, { replacements: [producaoId] });
        const loteProducaoId = prodRows && prodRows[0] ? prodRows[0].LOTE_PRODUCAO : null;
        if (!loteProducaoId) return;

        const [countRows] = await dbProducao.query(
            `SELECT COUNT(CODIGO) AS QUANTIDADE,
                    (SELECT COUNT(CODIGO) FROM producoes WHERE LOTE_PRODUCAO = ? AND SITUACAO = 'E') AS QUANTIDADE_ENCERRADA
             FROM producoes WHERE LOTE_PRODUCAO = ?;`,
            { replacements: [loteProducaoId, loteProducaoId] }
        );
        const info = countRows[0];
        if (parseInt(info.QUANTIDADE) === parseInt(info.QUANTIDADE_ENCERRADA)) {
            await dbPrincipal.query(`UPDATE lotes_producao SET SITUACAO = 'ENCERRADO' WHERE idlotes_producao = ?;`, { replacements: [loteProducaoId] });
        }
    } catch (err) {
        console.error('[ENCERRAR PRODUCAO] Não foi possível atualizar situação do lote de produção:', err);
    }
}

// Núcleo do encerramento de produção, reutilizável tanto pela rota HTTP (module.exports.encerrar)
// quanto pela cascata automática de apontamento (quando FATURAR_ENCERRAR_FINALIZAR_OP = 'S' e a
// última etapa da OP é finalizada - ver apontamento.js). Retorna { sucesso, status, mensagem, ... }
// em vez de responder via res, para não acoplar essa lógica a um ciclo de requisição HTTP.
async function encerrarProducaoCore(producaoId) {
    const [prodRows] = await dbProducao.query(
        `SELECT CODIGO, PRODUTO, INICIO, SITUACAO, LOTE_PRODUCAO FROM producoes WHERE CODIGO = ? LIMIT 1;`,
        { replacements: [producaoId] }
    );
    if (!prodRows || prodRows.length === 0) {
        return { sucesso: false, status: 404, mensagem: 'Ordem de produção não encontrada.' };
    }
    const producao = prodRows[0];

    if (producao.SITUACAO === 'E') {
        return { sucesso: false, status: 400, mensagem: 'Esta ordem de produção já está encerrada.' };
    }

    if (!producao.INICIO || String(producao.INICIO).startsWith('0000-00-00')) {
        return { sucesso: false, status: 400, mensagem: 'É necessário informar a Data de Início antes de encerrar.' };
    }

    const [produtoRows] = await dbPublico.query(
        `SELECT CODIGO, DESCRICAO, MARCA, GRUPO FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
        { replacements: [producao.PRODUTO] }
    );
    const produtoPrincipal = produtoRows && produtoRows[0] ? produtoRows[0] : null;

    const setorProducao = await buscarSetorProducao();

    if (produtoPrincipal) {
        const msgBalancoAberto = await verificarBalancoAberto(produtoPrincipal.MARCA, produtoPrincipal.GRUPO, setorProducao);
        if (msgBalancoAberto) {
            return { sucesso: false, status: 409, mensagem: msgBalancoAberto };
        }
        const msgBalancoEncerrado = await verificarBalancoEncerrado(new Date(), produtoPrincipal.MARCA, produtoPrincipal.GRUPO, setorProducao);
        if (msgBalancoEncerrado) {
            return { sucesso: false, status: 409, mensagem: msgBalancoEncerrado };
        }
    }

    const [componentes] = await dbProducao.query(
        `SELECT PRODUTO, SETOR, UTILIZADO, PERDIDO, SUBST, PROD_SUBST, QTDE_PROD FROM ajuste_empenho WHERE PRODUCAO = ?;`,
        { replacements: [producaoId] }
    );

    const parametros = await buscarParametrosProducao();

    // Valida Lote/Série obrigatório dos componentes, igual ao Delphi - só entra em vigor
    // quando o parâmetro global CONTR_LOTE_SERIE não está em modo 'L' (Lote único/livre).
    if (parametros.CONTR_LOTE_SERIE !== 'L' && componentes.length > 0) {
        const idsComponentes = [...new Set(componentes.map(c => c.PRODUTO))];
        const [prodsLote] = await dbPublico.query(
            `SELECT CODIGO FROM cad_prod WHERE CODIGO IN (?) AND CONTR_LOTE_SERIE = 'S';`,
            { replacements: [idsComponentes] }
        );
        if (prodsLote.length > 0) {
            return {
                sucesso: false,
                status: 400,
                mensagem: 'Existem componentes com controle de Lote/Série obrigatório nesta OP. O encerramento com controle de lote/série ainda não é suportado por esta tela - utilize o SAX desktop.'
            };
        }
    }

    await dbProducao.query(`UPDATE producoes SET TERMINO = NOW(), SITUACAO = 'E' WHERE CODIGO = ?;`, { replacements: [producaoId] });

    let totalMovimentos = 0;
    for (const componente of componentes) {
        const movimentos = await lancarEstoqueComponente(
            producaoId,
            produtoPrincipal ? produtoPrincipal.CODIGO : 0,
            componente,
            setorProducao,
            parametros
        );
        totalMovimentos += movimentos.length;
    }

    await atualizarSituacaoLoteProducaoWeb(producaoId);

    console.log(`[ORDENS PRODUCAO] Encerramento da produção - Cód.: ${producaoId}`);

    return {
        sucesso: true,
        mensagem: `Ordem de produção ${helper.verificarCodificarPk(producaoId)} encerrada com sucesso.`,
        movimentosEstoque: totalMovimentos
    };
}
module.exports.encerrarProducaoCore = encerrarProducaoCore;

// POST /ordens_producao/:id/encerrar - equivalente web de TCad_Producao.btnEncerrarClick
module.exports.encerrar = async function (req, res) {
    try {
        // Permissão 424.06 (Encerrar) conferida na rota, como btnEncerrarClick do desktop
        const producaoId = helper.verificarDecodificarPk(req.params.id);
        if (!(await visibilidade.liberada(req, producaoId, { proprias: true }))) return naoEncontrada(res, req.params.id);
        const resultado = await encerrarProducaoCore(producaoId);

        if (!resultado.sucesso) {
            return res.status(resultado.status || 400).json({ success: false, message: resultado.mensagem });
        }

        res.json({ success: true, message: resultado.mensagem, movimentos_estoque: resultado.movimentosEstoque });
    } catch (err) {
        console.error('[ORDENS PRODUCAO CONTROLLER] Erro ao encerrar produção:', err);
        res.status(500).json({ success: false, message: 'Erro ao encerrar ordem de produção.', error: err.message });
    }
};
