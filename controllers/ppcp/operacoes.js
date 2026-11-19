const visibilidade = require('../../utils/visibilidade_producao');
const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Operacoes = require('../../models/ppcp/operacoes');
const ItemOperacao = require('../../models/ppcp/itemoperacao');
const helper = require('../../utils/helper.util');

// Cadastro de roteiros de produção (operacoes + itemoperacao): regras, validação (422), exclusão (409) e auditoria
// ficam em ./roteiro.js; aqui só a ligação com as rotas /operacoes de sempre.
const roteiro = require('./roteiro');
module.exports.index = (req, res) => roteiro.index(req, res);
module.exports.read = (req, res) => roteiro.read(req, res);
module.exports.create = (req, res) => roteiro.create(req, res);
module.exports.update = (req, res) => roteiro.update(req, res);
module.exports.delete = (req, res) => roteiro.delete(req, res);
module.exports.filtros = (req, res) => roteiro.filtros(req, res);
module.exports.resumo = (req, res) => roteiro.resumo(req, res);
module.exports.ordensDoRoteiro = (req, res) => roteiro.ordens(req, res);
module.exports.produtosDoRoteiro = (req, res) => roteiro.produtos(req, res);
module.exports.previaExclusao = (req, res) => roteiro.previaExclusao(req, res);
module.exports.buscasRoteiro = (req, res) => roteiro.buscas(req, res);
module.exports.proximoRoteiro = (req, res) => roteiro.proximo(req, res);
module.exports.marcarPadrao = (req, res) => roteiro.marcarPadrao(req, res);
// Importador de estrutura: grava as etapas no roteiro próprio do produto (nunca no do grupo; sem filtrar por setor)
module.exports.salvarRoteiroEItens = (produtoId, etapas, req = null) => roteiro.salvarRoteiroEItens(produtoId, etapas, req);

// Consulta e monta os dados completos das operações ativas para o painel estilo Kanban e Lista
module.exports.painel = async function (req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const Produto = require('../../models/compra/produto');
        const Pedido = require('../../models/vendas/pedido');
        const Projeto = require('../../models/geral/projeto');
        const Colaborador = require('../../models/vendas/colaborador');

        // Busca todas as células de trabalho
        const [celulasDb] = await dbProducao.query(
            `SELECT CODIGO, NOME FROM celulas_trab ORDER BY NOME ASC;`
        );

        // Busca todas as máquinas disponíveis
        const [maquinasDb] = await dbProducao.query(
            `SELECT CODIGO, DESCRICAO, CELULA_TRAB FROM maquinas ORDER BY DESCRICAO ASC;`
        );

        // Motivos de perda ativos (PPCP > Cadastros > Motivos de perda): a lista é para informar novas perdas. As tabelas
        // motivo_perda/apon_perda/apon_retalho vêm de scripts_banco/script_ppcp_apontamento.sql (não são criadas aqui)
        let motivosPerdaDb = [];
        try {
            const [motivos] = await dbProducao.query(
                `SELECT CODIGO, DESCRICAO FROM motivo_perda${(await require('../../services/ppcp/roteiro').temColuna('motivo_perda', 'ATIVO')) ? " WHERE COALESCE(ATIVO, 'S') <> 'N'" : ''} ORDER BY DESCRICAO ASC;`
            );
            motivosPerdaDb = motivos || [];
        } catch (eMotivo) {
            console.error('[OPERACOES CONTROLLER] Motivos de perda indisponíveis (aplique scripts_banco/script_ppcp_apontamento.sql):', eMotivo.message);
        }

        // Limita a busca das últimas operações para alta performance (padrão 500)
        let limitVal = parseInt(req.query.limit || 500);
        let limitClause = (limitVal > 0 && limitVal <= 2000) ? `LIMIT ${limitVal}` : 'LIMIT 500';

        // Monta a consulta de operações de produção otimizada trazendo também a máquina associada
        const queryOps = `
            SELECT 
                op.ID,
                op.PRODUCAO,
                op.COD_BARRAS,
                op.SEQUENCIA,
                op.DESCRICAO,
                op.SITUACAO,
                op.TEMPO_PREV,
                op.COD_RECURSO,
                op.COD_CELULA_TER,
                op.DATA_INICIO,
                op.DATA_FIM,
                p.COD_PRODUCAO,
                p.PRODUTO,
                p.QUANTIDADE,
                p.INICIO AS OP_INICIO,
                p.PREVISAO AS OP_PREVISAO,
                p.SITUACAO AS OP_SITUACAO,
                p.TERMINO AS OP_TERMINO,
                p.PRODUCAO_USUARIO_ID,
                c.NOME AS CELULA_NOME,
                r.NOME AS RECURSO_NOME,
                r.COD_TIPO AS MAQUINA_ID,
                m.DESCRICAO AS MAQUINA_NOME
            FROM operacao_producao op
            LEFT JOIN producoes p ON p.CODIGO = op.PRODUCAO
            LEFT JOIN celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
            LEFT JOIN recursos r ON r.CODIGO = op.COD_RECURSO
            LEFT JOIN maquinas m ON m.CODIGO = r.COD_TIPO
            WHERE 1 = 1 ${await visibilidade.condicao(req, 'p')}
            ORDER BY op.ID DESC
            ${limitClause};
        `;

        const [rowsOps] = await dbProducao.query(queryOps);

        if (!rowsOps || rowsOps.length === 0) {
            return res.json({
                success: true,
                celulas: celulasDb || [],
                maquinas: maquinasDb || [],
                data: [],
                summary: { total: 0, programado: 0, em_andamento: 0, finalizado: 0, atrasado: 0, pausado: 0 }
            });
        }

        // Mapeia produções e busca vínculos com pedidos
        const producaoIds = [...new Set(rowsOps.map(row => row.PRODUCAO).filter(Boolean))];
        let pedProdMap = {};

        if (producaoIds.length > 0) {
            const [pedProds] = await dbProducao.query(
                `SELECT PRODUCAO, PEDIDO FROM ped_prod WHERE PRODUCAO IN (?)`,
                { replacements: [producaoIds] }
            );
            (pedProds || []).forEach(pp => {
                pedProdMap[pp.PRODUCAO] = pp.PEDIDO;
            });
        }

        // Mapeia histórico de apontamentos reais para obter os timestamps exatos de início e término de cada operação.
        // Há dois jeitos de gravar o apontamento: o desktop (e controllers/ppcp/apontamento.js) mantém uma linha por
        // operação, com DATA_INICIO/HORA_INICIO do início e DATA_TERMINO/HORA_TERMINO do fim; o apontamento em lote
        // deste painel grava uma linha por evento (início, pausa, fim) com a hora do evento em DATA_INICIO/HORA_INICIO.
        // Início real: o mais cedo entre as linhas já iniciadas; fim real: o término da linha finalizada ou, sem ele,
        // a hora do evento de fim. A situação da última linha vale quando operacao_producao ficou em NÃO INICIADA
        // (o desktop só atualiza o apontamento).
        const opIds = rowsOps.map(row => row.ID).filter(Boolean);
        let apontamentosMap = {};
        if (opIds.length > 0) {
            try {
                const [apontamentosRows] = await dbProducao.query(
                    `SELECT
                        OPERACAO_PRODUCAO_ID,
                        MIN(CASE WHEN UPPER(TRIM(SITUACAO)) NOT IN ('NAO INICIADA', 'NÃO INICIADA', '') AND DATA_INICIO > '1900-01-01'
                                 THEN TIMESTAMP(DATA_INICIO, HORA_INICIO) END) as DATA_REAL_INICIO,
                        MAX(CASE WHEN UPPER(TRIM(SITUACAO)) IN ('FINALIZADA', 'FINALIZADO', 'FIM')
                                 THEN IF(DATA_TERMINO > '1900-01-01', TIMESTAMP(DATA_TERMINO, HORA_TERMINO),
                                         IF(DATA_INICIO > '1900-01-01', TIMESTAMP(DATA_INICIO, HORA_INICIO), NULL)) END) as DATA_REAL_FIM,
                        SUBSTRING_INDEX(GROUP_CONCAT(UPPER(TRIM(SITUACAO)) ORDER BY ID_REGISTRO DESC SEPARATOR '|'), '|', 1) as ULTIMA_SITUACAO
                     FROM apontamento
                     WHERE OPERACAO_PRODUCAO_ID IN (?)
                     GROUP BY OPERACAO_PRODUCAO_ID`,
                    { replacements: [opIds] }
                );
                (apontamentosRows || []).forEach(a => {
                    apontamentosMap[a.OPERACAO_PRODUCAO_ID] = {
                        dataRealInicio: a.DATA_REAL_INICIO ? new Date(a.DATA_REAL_INICIO) : null,
                        dataRealFim: a.DATA_REAL_FIM ? new Date(a.DATA_REAL_FIM) : null,
                        ultimaSituacao: a.ULTIMA_SITUACAO || ''
                    };
                });
            } catch (eAp) {
                console.error('[OPERACOES CONTROLLER] Erro ao consultar apontamentos reais:', eAp);
            }
        }

        // Busca dados dos produtos no banco principal
        const produtoIds = [...new Set(rowsOps.map(row => row.PRODUTO).filter(Boolean))];
        let produtosMap = {};
        if (produtoIds.length > 0) {
            const produtos = await Produto.findAll({
                where: { codigo: { [Op.in]: produtoIds } },
                attributes: ['codigo', 'descricao'],
                raw: true
            });
            (produtos || []).forEach(p => {
                produtosMap[p.codigo] = p.descricao;
            });
        }

        // Busca pedidos para obter códigos de projeto, id_interna e vendedores/responsáveis
        const pedidoCodigos = [...new Set(Object.values(pedProdMap).filter(Boolean))];
        let pedidoMap = {};
        let pedidoIdInternaMap = {};
        let pedidoVendedorMap = {};
        let projetoIds = [];
        if (pedidoCodigos.length > 0) {
            const pedidos = await Pedido.findAll({
                where: { codigo: { [Op.in]: pedidoCodigos } },
                attributes: ['codigo', 'id_interna', 'id_projeto', 'vendedor_id'],
                raw: true
            });
            (pedidos || []).forEach(p => {
                pedidoMap[p.codigo] = p.id_projeto;
                pedidoIdInternaMap[p.codigo] = p.id_interna;
                pedidoVendedorMap[p.codigo] = p.vendedor_id;
                if (p.id_projeto) projetoIds.push(p.id_projeto);
            });
        }

        // Busca projetos
        let projetosMap = {};
        if (projetoIds.length > 0) {
            // Consulta os projetos referentes aos pedidos mapeados utilizando id_projeto
            const projetos = await Projeto.findAll({
                where: { id_projeto: { [Op.in]: [...new Set(projetoIds)] } },
                attributes: ['id_projeto', 'descricao'],
                raw: true
            });
            (projetos || []).forEach(proj => {
                projetosMap[proj.id_projeto] = proj.descricao;
            });
        }

        // Busca colaboradores/usuários responsáveis das produções e pedidos
        const usuarioIdsFromOps = rowsOps.map(row => row.PRODUCAO_USUARIO_ID).filter(Boolean);
        const usuarioIdsFromPeds = Object.values(pedidoVendedorMap).filter(Boolean);
        const todosUsuarioIds = [...new Set([...usuarioIdsFromOps, ...usuarioIdsFromPeds])];
        let colaboradoresMap = {};

        if (todosUsuarioIds.length > 0) {
            const colaboradores = await Colaborador.findAll({
                where: { codigo: { [Op.in]: todosUsuarioIds } },
                attributes: ['codigo', 'nome', 'apelido'],
                raw: true
            });
            (colaboradores || []).forEach(c => {
                colaboradoresMap[c.codigo] = (c.apelido && c.apelido.trim() !== '') ? c.apelido : c.nome;
            });
        }

        const agora = new Date();

        // Processa cada linha de operação formatando o status e metadados
        const operacoesFormatadas = rowsOps.map(row => {
            const numPedido = pedProdMap[row.PRODUCAO] || null;
            const codInternoPedido = numPedido ? (pedidoIdInternaMap[numPedido] || null) : null;
            const idProjeto = numPedido ? pedidoMap[numPedido] : null;
            const nomeProjeto = idProjeto ? (projetosMap[idProjeto] || `PROJ-${idProjeto}`) : 'SEM PROJETO';

            const codCel = row.COD_CELULA_TER || 1;
            const strCelCode = 'CEL' + String(codCel).padStart(2, '0');
            const strCelName = row.CELULA_NOME || `Célula ${String(codCel).padStart(2, '0')}`;

            const aponData = apontamentosMap[row.ID] || {};
            let sitBruta = String(row.SITUACAO || '').toUpperCase().trim();
            // O desktop atualiza só o apontamento: com a operação ainda em NÃO INICIADA, vale a última situação apontada
            if ((!sitBruta || ['NÃO INICIADA', 'NAO INICIADA'].includes(sitBruta)) && aponData.ultimaSituacao) {
                sitBruta = aponData.ultimaSituacao;
            }
            // Operação pausada já começou: fica em andamento (ou em atraso), marcada como pausada
            const isPausada = ['PAUSADO', 'PAUSADA'].includes(sitBruta);
            // OP encerrada não tem mais operação a fazer: o que ficou sem apontamento de fim conta como finalizado
            const opEncerrada = String(row.OP_SITUACAO || '').toUpperCase() === 'E';
            const isFinalizada = opEncerrada || ['FINALIZADA', 'FINALIZADO', 'CONCLUÍDA', 'CONCLUIDA', 'CONCLUIDO', 'FIM'].includes(sitBruta);

            function parseValidDate(val) {
                if (!val) return null;
                if (typeof val === 'string') {
                    const str = val.trim();
                    if (str.startsWith('0000-00-00') || str.startsWith('1899-12-30')) return null;
                    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(str)) {
                        const d = new Date(str.replace(' ', 'T'));
                        return isNaN(d.getTime()) || d.getFullYear() <= 1900 ? null : d;
                    }
                }
                if (val instanceof Date) {
                    if (isNaN(val.getTime()) || val.getFullYear() <= 1900) return null;
                    return val;
                }
                const d = new Date(val);
                return isNaN(d.getTime()) || d.getFullYear() <= 1900 ? null : d;
            }

            let dataInicioOp = null;
            let dataFimOp = null;

            if (isFinalizada) {
                // Na coluna Finalizada, prioriza a data real do apontamento de início (quando foi para Em Andamento)
                dataInicioOp = aponData.dataRealInicio || parseValidDate(row.DATA_INICIO) || parseValidDate(row.OP_INICIO);
                // Data fim prioritariamente é o momento em que se deu o apontamento de conclusão / finalização
                dataFimOp = aponData.dataRealFim || parseValidDate(row.DATA_FIM) || parseValidDate(row.OP_TERMINO) || parseValidDate(row.OP_PREVISAO);
            } else if (isPausada || ['EM ANDAMENTO', 'EM_ANDAMENTO', 'INICIADA', 'INICIADO'].includes(sitBruta)) {
                dataInicioOp = aponData.dataRealInicio || parseValidDate(row.DATA_INICIO) || parseValidDate(row.OP_INICIO);
                dataFimOp = parseValidDate(row.DATA_FIM) || parseValidDate(row.OP_PREVISAO);
            } else {
                dataInicioOp = parseValidDate(row.DATA_INICIO) || parseValidDate(row.OP_INICIO);
                dataFimOp = parseValidDate(row.DATA_FIM) || parseValidDate(row.OP_PREVISAO);
            }

            const isEmAndamento = !isFinalizada && (isPausada || ['EM ANDAMENTO', 'EM_ANDAMENTO', 'INICIADA', 'INICIADO'].includes(sitBruta));

            let estaAtrasado = false;
            let atrasadoDesde = null;
            let tipoAtraso = null;
            let tempoAtrasadoMs = 0;

            if (!isFinalizada) {
                // Trata como atrasado estritamente operações já em andamento cujo prazo de término expirou
                if (isEmAndamento && dataFimOp && dataFimOp < agora) {
                    estaAtrasado = true;
                    atrasadoDesde = dataFimOp;
                    tipoAtraso = 'FIM';
                    tempoAtrasadoMs = agora.getTime() - dataFimOp.getTime();
                }
            }

            let statusCalculado = 'PROGRAMADO';
            if (isFinalizada) {
                statusCalculado = 'FINALIZADO';
            } else if (isEmAndamento && estaAtrasado) {
                statusCalculado = 'ATRASADO';
            } else if (isEmAndamento) {
                statusCalculado = 'EM_ANDAMENTO';
            } else {
                statusCalculado = 'PROGRAMADO';
            }

            // Identifica se a operação programada está com início expirado (início atrasado)
            const isProgramadoAtrasado = (!isFinalizada && !isEmAndamento && dataInicioOp && dataInicioOp < agora);

            // Identifica o colaborador responsável pela ordem de produção (ou pedido)
            const idColabResp = row.PRODUCAO_USUARIO_ID || (numPedido ? pedidoVendedorMap[numPedido] : null);
            const nomeResponsavel = idColabResp ? (colaboradoresMap[idColabResp] || row.RECURSO_NOME || 'Não atribuído') : (row.RECURSO_NOME || 'Não atribuído');

            return {
                id: helper.verificarCodificarPk(row.ID),
                codigo_original: row.ID,
                // Número da OP (producoes.CODIGO) e código da produção: "Imprimir etiqueta" e "Abrir a OP" do Kanban
                producao: row.PRODUCAO || null,
                cod_producao: row.COD_PRODUCAO || null,
                recurso: row.RECURSO_NOME || null,
                cell: strCelCode,
                cellId: codCel,
                cellName: strCelName,
                priority: row.SEQUENCIA || 1,
                code: row.COD_BARRAS || `OP-${row.PRODUCAO}`,
                cod_barras: row.COD_BARRAS || '',
                cod_interno: codInternoPedido || (numPedido ? String(numPedido) : '-'),
                id_interna: codInternoPedido || (numPedido ? String(numPedido) : '-'),
                quantidade: row.QUANTIDADE ? parseFloat(row.QUANTIDADE) : 0,
                name: row.DESCRICAO || produtosMap[row.PRODUTO] || `Operação ${row.ID}`,
                status: statusCalculado,
                situacaoOriginal: row.SITUACAO || 'NÃO INICIADA',
                pausada: isPausada && !isFinalizada,
                worker: nomeResponsavel,
                startTime: (isEmAndamento || isFinalizada) ? dataInicioOp : null,
                endTime: isFinalizada ? dataFimOp : null,
                dataInicio: dataInicioOp ? dataInicioOp.toISOString() : null,
                dataFim: dataFimOp ? dataFimOp.toISOString() : null,
                atrasado: estaAtrasado,
                programadoAtrasado: Boolean(isProgramadoAtrasado),
                atrasadoDesde: atrasadoDesde ? atrasadoDesde.toISOString() : null,
                tipoAtraso: tipoAtraso,
                tempoAtrasadoMs: tempoAtrasadoMs,
                projeto: nomeProjeto,
                idProjeto: idProjeto,
                pedido: numPedido ? String(numPedido) : '-',
                ordemProducao: row.COD_PRODUCAO ? `OP-${row.COD_PRODUCAO}` : `OP-${row.PRODUCAO}`,
                dataProgramada: dataInicioOp || agora,
                maquinaId: row.MAQUINA_ID || null,
                maquinaNome: row.MAQUINA_NOME || null
            };
        });

        // Contabiliza resumo dos cards
        const summary = {
            total: operacoesFormatadas.length,
            programado: operacoesFormatadas.filter(o => o.status === 'PROGRAMADO').length,
            em_andamento: operacoesFormatadas.filter(o => o.status === 'EM_ANDAMENTO').length,
            finalizado: operacoesFormatadas.filter(o => o.status === 'FINALIZADO').length,
            atrasado: operacoesFormatadas.filter(o => o.status === 'ATRASADO').length,
            // Pausadas: já contadas em em_andamento ou atrasado
            pausado: operacoesFormatadas.filter(o => o.pausada).length
        };

        res.json({
            success: true,
            celulas: celulasDb || [],
            maquinas: maquinasDb || [],
            motivosPerda: motivosPerdaDb || [],
            summary: summary,
            data: operacoesFormatadas
        });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao listar painel:', err);
        res.status(500).json({ success: false, message: 'Erro ao carregar dados do painel.', error: err.message });
    }
};

// Apontamento em lote do painel: gravado pelo serviço único do apontamento (services/ppcp/apontamento.js), no mesmo
// modelo do apontamento direto e do aplicativo — ver controllers/ppcp/operacoes_apontamento.js
module.exports.apontamentoLote = (req, res) => require('./operacoes_apontamento').apontamentoLote(req, res);

// Retorna a estrutura de engenharia do produto e estoques no setor permitido do usuário logado
module.exports.engenhariaProduto = async function (req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const dbPrincipal = require('../../databases/sq_principal');
        const Produto = require('../../models/compra/produto');
        const Pedido = require('../../models/vendas/pedido');
        const Setor = require('../../models/compra/setor');
        const SetorVendedor = require('../../models/compra/setores_vendedor');
        const Colaborador = require('../../models/vendas/colaborador');
        const ProdEngenharia = require('../../models/auxiliares/prod_engenharia');
        const AjusteEmpenho = require('../../models/ppcp/ajuste_empenho');
        const ProdutoSetor = require('../../models/compra/produto_setor');
        const UnidProd = require('../../models/geral/unid_prod');

        const decOpId = helper.verificarDecodificarPk(req.params.id);

        if (!decOpId) {
            return res.status(400).json({ success: false, message: 'Identificador de operação inválido.' });
        }
        if (!(await visibilidade.operacoesLiberadas(req, [decOpId]))) {
            return res.status(404).json({ success: false, message: 'Operação não encontrada.' });
        }

        // 1. Busca os dados da operação, da produção e da célula vinculada com seu estoque_id
        const [opsRows] = await dbProducao.query(
            `SELECT 
                op.ID,
                op.PRODUCAO,
                op.DESCRICAO AS OP_DESCRICAO,
                op.COD_BARRAS,
                op.SEQUENCIA,
                op.COD_CELULA_TER,
                c.NOME AS CELULA_NOME,
                c.ESTOQUE_ID AS CELULA_ESTOQUE_ID,
                p.COD_PRODUCAO,
                p.PRODUTO,
                p.QUANTIDADE AS OP_QUANTIDADE,
                p.SITUACAO AS OP_SITUACAO
             FROM operacao_producao op
             LEFT JOIN producoes p ON p.CODIGO = op.PRODUCAO
             LEFT JOIN celulas_trab c ON c.CODIGO = op.COD_CELULA_TER
             WHERE op.ID = ?
             LIMIT 1;`,
            { replacements: [decOpId] }
        );

        if (!opsRows || opsRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Operação não encontrada.' });
        }

        const opRow = opsRows[0];
        const produtoId = opRow.PRODUTO;
        const qtdOp = parseFloat(opRow.OP_QUANTIDADE) || 1;

        // 2. Busca informações do produto principal fabricado
        let produtoPai = null;
        if (produtoId) {
            produtoPai = await Produto.findOne({
                where: { codigo: produtoId },
                attributes: ['codigo', 'descricao', 'num_original'],
                raw: true
            });
        }

        // 3. Busca pedido vinculado à produção
        let numPedido = null;
        let idInternaPedido = null;
        if (opRow.PRODUCAO) {
            const [pedProds] = await dbProducao.query(
                `SELECT PEDIDO FROM ped_prod WHERE PRODUCAO = ? LIMIT 1;`,
                { replacements: [opRow.PRODUCAO] }
            );
            if (pedProds && pedProds.length > 0) {
                numPedido = pedProds[0].PEDIDO;
                const pedidoInfo = await Pedido.findOne({
                    where: { codigo: numPedido },
                    attributes: ['codigo', 'id_interna'],
                    raw: true
                });
                if (pedidoInfo) {
                    idInternaPedido = pedidoInfo.id_interna;
                }
            }
        }

        // 4. Identifica os setores que o usuário logado tem permissão de acesso
        const userId = req.userId;
        let setoresDb = [];
        let setorPadraoId = null;

        if (userId) {
            const usuario = await Colaborador.findOne({ where: { codigo: userId } });
            const isSupervisor = (req.supervisor === 'S') || (usuario && (usuario.supervisor === 'S' || usuario.SUPERVISOR === 'S'));

            if (!isSupervisor) {
                // Usuário comum: busca APENAS os setores vinculados em setores_vendedor
                const setVend = await SetorVendedor.findAll({ where: { vendedor: userId }, raw: true });
                if (setVend && setVend.length > 0) {
                    const permitidosIds = setVend.map(sv => sv.setor || sv.COD_SETOR).filter(Boolean);
                    const padraoItem = setVend.find(sv => sv.padrao === 'S' || sv.PADRAO === 'S');
                    if (padraoItem) {
                        setorPadraoId = padraoItem.setor || padraoItem.COD_SETOR;
                    }
                    if (permitidosIds.length > 0) {
                        setoresDb = await Setor.findAll({
                            where: { codigo: { [Op.in]: permitidosIds } },
                            order: [['nome', 'ASC']],
                            raw: true
                        });
                    }
                }
            } else {
                // Usuário supervisor: acesso a todos os setores
                setoresDb = await Setor.findAll({
                    order: [['nome', 'ASC']],
                    raw: true
                });
            }
        }

        const setoresFormatados = (setoresDb || []).map(s => {
            const codNum = parseInt(s.codigo || s.CODIGO);
            return {
                codigo: codNum,
                nome: s.nome || s.NOME || `Setor ${codNum}`,
                padrao: setorPadraoId ? (codNum === parseInt(setorPadraoId)) : false
            };
        });

        // 5. Determina o setor ativo a ser consultado (estritamente dentro dos setores permitidos)
        let setorAtivoId = null;
        if (req.query.setorId) {
            const reqSetorNum = parseInt(req.query.setorId);
            const existePermitido = setoresFormatados.find(s => s.codigo === reqSetorNum);
            if (existePermitido) {
                setorAtivoId = reqSetorNum;
            }
        }

        // 6. Lista todos os setores ativos da empresa para seleção em transferências
        const todosSetoresDb = await Setor.findAll({
            where: { ativo: 'S' },
            order: [['nome', 'ASC']],
            raw: true
        });
        const todosSetoresFormatados = (todosSetoresDb || []).map(s => {
            const codNum = parseInt(s.codigo || s.CODIGO);
            return {
                codigo: codNum,
                nome: s.nome || s.NOME || `Setor ${codNum}`
            };
        });

        // 7. Identifica se a célula da operação possui um estoque_id vinculado (tabela celulas_trab)
        let setorDestinoCelula = null;
        if (opRow.CELULA_ESTOQUE_ID) {
            const codEstoqueCelula = parseInt(opRow.CELULA_ESTOQUE_ID);
            const setorEncontrado = todosSetoresFormatados.find(s => s.codigo === codEstoqueCelula);
            if (setorEncontrado) {
                setorDestinoCelula = setorEncontrado;
            } else {
                const [sRows] = await dbPrincipal.query(
                    `SELECT CODIGO, NOME FROM setores WHERE CODIGO = ? LIMIT 1;`,
                    { replacements: [codEstoqueCelula] }
                );
                if (sRows && sRows.length > 0) {
                    setorDestinoCelula = {
                        codigo: parseInt(sRows[0].CODIGO),
                        nome: sRows[0].NOME
                    };
                }
            }
        }

        // Se a célula possui estoque_id configurado e não foi passado setorId na query, prioriza o estoque da célula
        if (setorDestinoCelula && !req.query.setorId) {
            setorAtivoId = setorDestinoCelula.codigo;
            if (!setoresFormatados.some(s => s.codigo === setorDestinoCelula.codigo)) {
                setoresFormatados.unshift({
                    codigo: setorDestinoCelula.codigo,
                    nome: setorDestinoCelula.nome,
                    padrao: true
                });
            }
        }

        if (!setorAtivoId && setoresFormatados.length > 0) {
            const padrao = setoresFormatados.find(s => s.padrao);
            setorAtivoId = padrao ? padrao.codigo : setoresFormatados[0].codigo;
        }

        const setorAtivoObj = setoresFormatados.find(s => s.codigo === setorAtivoId) || setorDestinoCelula;

        // 8. Busca os componentes na engenharia da OP (ajuste_empenho) ou na engenharia mestre (com_prod)
        let componentesRaw = [];

        // Prioridade 1: Empenhos da própria Ordem de Produção (ajuste_empenho)
        if (opRow.PRODUCAO) {
            const empenhos = await AjusteEmpenho.findAll({
                where: { producao: opRow.PRODUCAO },
                raw: true
            });
            if (empenhos && empenhos.length > 0) {
                componentesRaw = empenhos.map(emp => ({
                    subproduto: emp.produto || emp.PRODUTO,
                    quantidade: (emp.quantidade || emp.QUANTIDADE) ? (parseFloat(emp.quantidade || emp.QUANTIDADE) / qtdOp) : 1
                }));
            }
        }

        // Prioridade 2: Se a OP não tiver empenhos gravados, busca na engenharia mestre (com_prod)
        if ((!componentesRaw || componentesRaw.length === 0) && produtoId) {
            componentesRaw = await ProdEngenharia.findAll({
                where: { produto: produtoId },
                order: [['seq', 'ASC'], ['codigo', 'ASC']],
                raw: true
            });
        }

        let componentesFormatados = [];

        if (componentesRaw && componentesRaw.length > 0) {
            const subprodutoIds = [...new Set(componentesRaw.map(c => c.subproduto || c.SUBPRODUTO).filter(Boolean))];

            // Busca detalhes dos produtos/componentes incluindo grupo_id
            let produtosSubMap = {};
            if (subprodutoIds.length > 0) {
                const produtosSub = await Produto.findAll({
                    where: { codigo: { [Op.in]: subprodutoIds } },
                    attributes: ['codigo', 'descricao', 'num_original', 'grupo_id'],
                    raw: true
                });
                (produtosSub || []).forEach(p => {
                    produtosSubMap[p.codigo] = p;
                });
            }

            // Busca os nomes dos grupos a partir da tabela cad_pgru
            const grupoIds = [...new Set(Object.values(produtosSubMap).map(p => p.grupo_id).filter(Boolean))];
            let gruposMap = {};
            if (grupoIds.length > 0) {
                const dbPublico = require('../../databases/sq_publico');
                const [gruposRows] = await dbPublico.query(
                    `SELECT CODIGO, NOME FROM cad_pgru WHERE CODIGO IN (?);`,
                    { replacements: [grupoIds] }
                );
                (gruposRows || []).forEach(g => {
                    gruposMap[g.CODIGO] = g.NOME;
                });
            }

            // Busca siglas das unidades de saída
            let unidadesMap = {};
            if (subprodutoIds.length > 0) {
                const unidades = await UnidProd.findAll({
                    where: { produto: { [Op.in]: subprodutoIds }, padr_sai: 'S' },
                    attributes: ['produto', 'sigla'],
                    raw: true
                });
                (unidades || []).forEach(u => {
                    unidadesMap[u.produto] = u.sigla;
                });
            }

            // Busca os estoques atuais dos produtos no setor ativo
            let estoqueMap = {};
            let localMap = {};
            if (subprodutoIds.length > 0 && setorAtivoId) {
                const prodsSetor = await ProdutoSetor.findAll({
                    where: {
                        produto: { [Op.in]: subprodutoIds },
                        setor: setorAtivoId
                    },
                    attributes: ['produto', 'estoque', 'local_produto'],
                    raw: true
                });
                (prodsSetor || []).forEach(ps => {
                    estoqueMap[ps.produto] = parseFloat(ps.estoque) || 0;
                    localMap[ps.produto] = ps.local_produto || '-';
                });
            }

            componentesFormatados = componentesRaw.map(comp => {
                const subId = comp.subproduto || comp.SUBPRODUTO;
                const prodInfo = produtosSubMap[subId] || {};
                const siglaUnid = unidadesMap[subId] || 'UN';
                const qtdUnitaria = parseFloat(comp.quantidade || comp.QUANTIDADE || 0);
                const qtdNecessaria = qtdUnitaria * qtdOp;
                const estoqueAtual = estoqueMap[subId] !== undefined ? estoqueMap[subId] : 0;
                const saldo = estoqueAtual - qtdNecessaria;
                const localizacao = localMap[subId] || '-';
                const grupoId = prodInfo.grupo_id || 0;
                const grupoNome = gruposMap[grupoId] || (grupoId ? `Grupo ${grupoId}` : '');

                return {
                    produto_id: subId,
                    codigo: subId,
                    descricao: prodInfo.descricao || `Insumo/Componente ${subId}`,
                    num_original: prodInfo.num_original || '',
                    grupo_id: grupoId,
                    grupo_nome: grupoNome,
                    unidade: siglaUnid,
                    qtd_unitaria: qtdUnitaria,
                    qtd_necessaria: qtdNecessaria,
                    estoque: estoqueAtual,
                    saldo: saldo,
                    status: saldo >= 0 ? 'SUFICIENTE' : 'INSUFICIENTE',
                    localizacao: localizacao
                };
            });
        }

        res.json({
            success: true,
            operacao: {
                id: helper.verificarCodificarPk(opRow.ID),
                codigo_original: opRow.ID,
                nome: opRow.OP_DESCRICAO,
                ordemProducao: opRow.COD_PRODUCAO ? `OP-${opRow.COD_PRODUCAO}` : `OP-${opRow.PRODUCAO}`,
                pedido: idInternaPedido || (numPedido ? String(numPedido) : '-'),
                num_pedido: numPedido,
                producao_id: opRow.PRODUCAO || 0,
                pedido_id: numPedido || 0,
                quantidade: qtdOp,
                celula_id: opRow.COD_CELULA_TER || null,
                celula_nome: opRow.CELULA_NOME || null,
                estoque_id: opRow.CELULA_ESTOQUE_ID ? parseInt(opRow.CELULA_ESTOQUE_ID) : null
            },
            celula: {
                codigo: opRow.COD_CELULA_TER || null,
                nome: opRow.CELULA_NOME || null,
                estoque_id: opRow.CELULA_ESTOQUE_ID ? parseInt(opRow.CELULA_ESTOQUE_ID) : null,
                setor_estoque: setorDestinoCelula
            },
            produto: {
                codigo: produtoPai ? helper.verificarCodificarPk(produtoPai.codigo) : '',
                codigo_original: produtoPai ? produtoPai.codigo : produtoId,
                descricao: produtoPai ? produtoPai.descricao : (opRow.OP_DESCRICAO || 'Produto sem descrição'),
                num_original: produtoPai ? produtoPai.num_original : ''
            },
            setores: setoresFormatados,
            todosSetores: todosSetoresFormatados,
            setoresDestino: setorDestinoCelula ? [setorDestinoCelula] : todosSetoresFormatados,
            setorAtivo: setorAtivoId,
            setorAtivoNome: setorAtivoObj ? setorAtivoObj.nome : `Setor ${setorAtivoId}`,
            componentes: componentesFormatados
        });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao obter engenharia do produto:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao consultar engenharia do produto.',
            error: err.message
        });
    }
};

// Retorna produtos do mesmo grupo para substituição na OP
module.exports.produtosSubstitutos = async function (req, res) {
    try {
        const dbPublico = require('../../databases/sq_publico');
        const dbPrincipal = require('../../databases/sq_principal');

        const grupoId = parseInt(req.query.grupo_id);
        if (!grupoId) {
            return res.status(400).json({ success: false, message: 'Grupo do produto não informado.' });
        }

        const setorId = req.query.setor_id ? parseInt(req.query.setor_id) : null;
        const excludeId = req.query.exclude_id ? parseInt(req.query.exclude_id) : null;
        const busca = req.query.busca ? String(req.query.busca).trim() : '';

        let sql = `SELECT CODIGO, DESCRICAO, num_original, GRUPO, CUSTO_MEDIO, ATIVO 
                   FROM cad_prod 
                   WHERE GRUPO = ? AND ATIVO = 'S'`;
        const params = [grupoId];

        if (excludeId) {
            sql += ` AND CODIGO != ?`;
            params.push(excludeId);
        }

        if (busca) {
            sql += ` AND (DESCRICAO LIKE ? OR CODIGO = ? OR num_original LIKE ?)`;
            params.push(`%${busca}%`, isNaN(busca) ? 0 : parseInt(busca), `%${busca}%`);
        }

        sql += ` ORDER BY DESCRICAO ASC LIMIT 100;`;

        const [produtosRows] = await dbPublico.query(sql, { replacements: params });

        if (!produtosRows || produtosRows.length === 0) {
            return res.json({ success: true, produtos: [] });
        }

        const prodIds = produtosRows.map(p => p.CODIGO);

        // Busca unidades padrão de saída
        let unidadesMap = {};
        const [unidsRows] = await dbPublico.query(
            `SELECT PRODUTO, SIGLA FROM unid_prod WHERE PRODUTO IN (?) AND PADR_SAI = 'S';`,
            { replacements: [prodIds] }
        );
        (unidsRows || []).forEach(u => {
            unidadesMap[u.PRODUTO] = u.SIGLA;
        });

        // Se setor_id informado, busca o estoque de cada produto no setor
        let estoquesMap = {};
        if (setorId) {
            const [estRows] = await dbPrincipal.query(
                `SELECT PRODUTO, ESTOQUE FROM prod_setor WHERE PRODUTO IN (?) AND SETOR = ?;`,
                { replacements: [prodIds, setorId] }
            );
            (estRows || []).forEach(e => {
                estoquesMap[e.PRODUTO] = parseFloat(e.ESTOQUE) || 0;
            });
        }

        const resultado = produtosRows.map(p => ({
            codigo: p.CODIGO,
            descricao: p.DESCRICAO,
            num_original: p.num_original || '',
            unidade: unidadesMap[p.CODIGO] || 'UN',
            custo_medio: parseFloat(p.CUSTO_MEDIO) || 0,
            estoque: estoquesMap[p.CODIGO] !== undefined ? estoquesMap[p.CODIGO] : 0
        }));

        res.json({ success: true, produtos: resultado });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao buscar produtos substitutos:', err);
        res.status(500).json({ success: false, message: 'Erro ao buscar produtos substitutos.', error: err.message });
    }
};

// Substitui um produto/componente na Ordem de Produção pelo produto selecionado (do mesmo grupo)
module.exports.substituirProduto = async function (req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const dbPublico = require('../../databases/sq_publico');
        const dbPrincipal = require('../../databases/sq_principal');
        const ProdEngenharia = require('../../models/auxiliares/prod_engenharia');
        const AjusteEmpenho = require('../../models/ppcp/ajuste_empenho');

        const { opId, produtoOriginalId, produtoNovoId } = req.body;

        const decOpId = helper.verificarDecodificarPk(opId);
        const decOrigId = helper.verificarDecodificarPk(produtoOriginalId);
        const decNovoId = helper.verificarDecodificarPk(produtoNovoId);

        if (!decOpId) {
            return res.status(400).json({ success: false, message: 'Identificador de operação inválido.' });
        }
        if (!decOrigId || !decNovoId) {
            return res.status(400).json({ success: false, message: 'Identificadores de produto inválidos.' });
        }
        if (parseInt(decOrigId) === parseInt(decNovoId)) {
            return res.status(400).json({ success: false, message: 'O produto substituto deve ser diferente do produto atual.' });
        }
        if (!(await visibilidade.operacoesLiberadas(req, [decOpId]))) {
            return res.status(404).json({ success: false, message: 'Operação não encontrada.' });
        }

        // 1. Busca os dados da operação e da produção vinculada
        const [opsRows] = await dbProducao.query(
            `SELECT op.ID, op.PRODUCAO, op.COD_BARRAS, op.OPERACAO, p.COD_PRODUCAO, p.PRODUTO, p.QUANTIDADE AS OP_QUANTIDADE
             FROM operacao_producao op
             LEFT JOIN producoes p ON p.CODIGO = op.PRODUCAO
             WHERE op.ID = ?
             LIMIT 1;`,
            { replacements: [decOpId] }
        );

        if (!opsRows || opsRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Operação não encontrada.' });
        }

        const opRow = opsRows[0];
        const producaoId = opRow.PRODUCAO;
        const qtdOp = parseFloat(opRow.OP_QUANTIDADE) || 1;

        if (!producaoId) {
            return res.status(400).json({ success: false, message: 'Operação sem ordem de produção vinculada.' });
        }

        // 2. Valida ambos os produtos em cad_prod
        const [origRows] = await dbPublico.query(
            `SELECT CODIGO, DESCRICAO, GRUPO, CUSTO_MEDIO FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
            { replacements: [decOrigId] }
        );
        const [novoRows] = await dbPublico.query(
            `SELECT CODIGO, DESCRICAO, GRUPO, CUSTO_MEDIO FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
            { replacements: [decNovoId] }
        );

        if (!origRows || origRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Produto original não encontrado no cadastro.' });
        }
        if (!novoRows || novoRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Produto substituto não encontrado no cadastro.' });
        }

        const prodOrig = origRows[0];
        const prodNovo = novoRows[0];

        // 3. Regra de negócio estrita: os produtos DEVEM ser do mesmo grupo
        if (parseInt(prodOrig.GRUPO) !== parseInt(prodNovo.GRUPO)) {
            return res.status(400).json({
                success: false,
                message: `O produto selecionado não pertence ao mesmo grupo do produto a ser substituído (Grupo ${prodOrig.GRUPO}).`
            });
        }

        const novoCusto = parseFloat(prodNovo.CUSTO_MEDIO) || 0;

        // 4. Atualiza a ordem de produção em ajuste_empenho
        // Verifica se a OP já possui empenhos registrados
        const [empenhosExistentes] = await dbProducao.query(
            `SELECT * FROM ajuste_empenho WHERE PRODUCAO = ?;`,
            { replacements: [producaoId] }
        );

        if (empenhosExistentes && empenhosExistentes.length > 0) {
            // Verifica se o produto original está presente nos empenhos
            const empenhoOrig = empenhosExistentes.find(e => parseInt(e.PRODUTO) === parseInt(decOrigId));
            if (empenhoOrig) {
                await dbProducao.query(
                    `UPDATE ajuste_empenho 
                     SET PRODUTO = ?, CUSTO = ? 
                     WHERE PRODUCAO = ? AND PRODUTO = ?;`,
                    { replacements: [decNovoId, novoCusto, producaoId, decOrigId] }
                );
            } else {
                // Caso o produto original não estivesse explicitamente, adiciona como empenho
                await dbProducao.query(
                    `INSERT INTO ajuste_empenho (PRODUCAO, PRODUTO, ITEM, CUSTO, QUANTIDADE, UTILIZADO, PERDIDO, DEVOLVIDO, SUBST, PROD_SUBST, QTDE_PROD, LOTE_PRODUTO, SETOR)
                     VALUES (?, ?, 1, ?, ?, 0, 0, 0, 0, 0, 0, '0', 1);`,
                    { replacements: [producaoId, decNovoId, novoCusto, qtdOp] }
                );
            }
        } else {
            // Se a OP não tinha registros em ajuste_empenho ainda, carrega da engenharia mestre (com_prod)
            const componentesMestre = await ProdEngenharia.findAll({
                where: { produto: opRow.PRODUTO },
                raw: true
            });

            if (componentesMestre && componentesMestre.length > 0) {
                for (let i = 0; i < componentesMestre.length; i++) {
                    const comp = componentesMestre[i];
                    const isTarget = parseInt(comp.subproduto) === parseInt(decOrigId);
                    const finalProdId = isTarget ? decNovoId : comp.subproduto;
                    const finalCusto = isTarget ? novoCusto : 0;
                    const qtdNecessaria = (parseFloat(comp.quantidade) || 1) * qtdOp;

                    await dbProducao.query(
                        `INSERT INTO ajuste_empenho (PRODUCAO, PRODUTO, ITEM, CUSTO, QUANTIDADE, UTILIZADO, PERDIDO, DEVOLVIDO, SUBST, PROD_SUBST, QTDE_PROD, LOTE_PRODUTO, SETOR)
                         VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, '0', 1);`,
                        { replacements: [producaoId, finalProdId, i + 1, finalCusto, qtdNecessaria] }
                    );
                }
            } else {
                // Insere diretamente o novo produto no empenho
                await dbProducao.query(
                    `INSERT INTO ajuste_empenho (PRODUCAO, PRODUTO, ITEM, CUSTO, QUANTIDADE, UTILIZADO, PERDIDO, DEVOLVIDO, SUBST, PROD_SUBST, QTDE_PROD, LOTE_PRODUTO, SETOR)
                     VALUES (?, ?, 1, ?, ?, 0, 0, 0, 0, 0, 0, '0', 1);`,
                    { replacements: [producaoId, decNovoId, novoCusto, qtdOp] }
                );
            }
        }

        // 5. Se houver transferências pendentes (SITUACAO = 'A') para esta OP contendo o produto antigo, atualiza
        try {
            await dbPrincipal.query(
                `UPDATE prod_movint pm
                 JOIN movinterno m ON m.CODIGO = pm.CODIGO
                 SET pm.PRODUTO = ?, pm.CUSTO = ?
                 WHERE pm.ORDEM_PRODUCAO_ID = ? AND pm.PRODUTO = ? AND m.SITUACAO = 'A';`,
                { replacements: [decNovoId, novoCusto, producaoId, decOrigId] }
            );
        } catch (errMov) {
            console.warn('[OPERACOES CONTROLLER] Aviso ao atualizar prod_movint pendente na substituição:', errMov.message);
        }

        // 6. Se o produto substituído for também o produto pai da OP, atualiza em producoes
        if (parseInt(opRow.PRODUTO) === parseInt(decOrigId)) {
            await dbProducao.query(
                `UPDATE producoes SET PRODUTO = ? WHERE CODIGO = ?;`,
                { replacements: [decNovoId, producaoId] }
            );
        }

        res.json({
            success: true,
            message: `Produto "${prodOrig.DESCRICAO}" substituído por "${prodNovo.DESCRICAO}" na Ordem de Produção com sucesso!`,
            produtoOriginal: { codigo: decOrigId, descricao: prodOrig.DESCRICAO },
            produtoNovo: { codigo: decNovoId, descricao: prodNovo.DESCRICAO }
        });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao substituir produto na OP:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao substituir produto na ordem de produção.',
            error: err.message
        });
    }
};

// Gera solicitação de transferência (movinterno + prod_movint) a partir dos componentes da engenharia
module.exports.solicitarTransferencia = async function (req, res) {
    const movinternoController = require('./movinterno');
    return await movinternoController.transferencia(req, res);
};

// Retorna os estoques de uma lista de produtos em um setor específico
module.exports.estoqueProdutosSetor = async function (req, res) {
    try {
        const { setorId, produtos } = req.body;
        const codSetor = parseInt(setorId);
        if (!codSetor || !produtos || !Array.isArray(produtos) || produtos.length === 0) {
            return res.json({ success: true, setorId: codSetor || 0, estoques: {} });
        }

        const ProdutoSetor = require('../../models/compra/produto_setor');
        const prodIds = produtos.map(p => parseInt(helper.verificarDecodificarPk(p))).filter(p => !isNaN(p) && p > 0);
        if (prodIds.length === 0) {
            return res.json({ success: true, setorId: codSetor, estoques: {} });
        }

        const prodsSetor = await ProdutoSetor.findAll({
            where: {
                produto: { [Op.in]: prodIds },
                setor: codSetor
            },
            attributes: ['produto', 'estoque'],
            raw: true
        });

        const estoquesMap = {};
        prodIds.forEach(id => {
            estoquesMap[id] = 0;
        });

        (prodsSetor || []).forEach(ps => {
            estoquesMap[ps.produto] = parseFloat(ps.estoque) || 0;
        });

        // Produtos com "Controla lote/série": a solicitação de transferência pede os lotes deles (modal compartilhado)
        const controlados = await require('../../databases/sq_publico').query(`SELECT CODIGO FROM cad_prod WHERE CODIGO IN (:ids) AND CONTR_LOTE_SERIE = 'S'`,
            { replacements: { ids: prodIds }, type: Sequelize.QueryTypes.SELECT }).catch(() => []);

        res.json({
            success: true,
            setorId: codSetor,
            estoques: estoquesMap,
            lote_serie: controlados.map((p) => Number(p.CODIGO))
        });
    } catch (err) {
        console.error('[OPERACOES CONTROLLER] Erro ao obter estoques por setor:', err);
        res.status(500).json({
            success: false,
            message: 'Erro interno ao consultar estoques por setor.',
            error: err.message
        });
    }
};


