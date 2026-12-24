const permissaoPpcp = require('../../middlewares/permissao_ppcp');
const Op = require('sequelize').Op;
const dbProducao = require('../../databases/sq_producao');
const dbPublico = require('../../databases/sq_publico');
const Fornecedor = require('../../models/compra/fornecedor');
const helper = require('../../utils/helper.util');
const usuarioServico = require('../../services/usuario');
const { etapaDaCelula } = require('../../services/ppcp/etapa_celula');
const servico = require('../../services/ppcp/apontamento');
const { ErroEstoque } = require('../../services/estoque/erro');

/**
 * Controller do apontamento de produção no chão de fábrica (equivalente web de u_cadastrooperacao.pas /
 * u_dm_operacao.pas do SAX desktop), usado pelo aplicativo e pela tela de apontamento. As regras e a gravação ficam
 * no serviço único services/ppcp/apontamento.js (o mesmo do apontamento em lote do painel), sempre em transação e
 * com auditoria (utils/auditoria.js). Contrato do aplicativo mantido: mesmos campos e respostas (produzido, perdido,
 * fornecedor_id, finalizar_operacao, cod_barras_entrada, op_encerrada, conta_pagar, requerConfirmacao, 400/409/422).
 */

const ID = (v) => helper.verificarDecodificarPk(v);

// Erro de regra (serviço de apontamento, rotina de estoque ou gatilho do financeiro) vira a resposta HTTP dele
function responderErro(res, erro, mensagemPadrao) {
    if (erro instanceof servico.ErroApontamento) {
        return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
    }
    if (erro instanceof ErroEstoque) {
        return res.status(erro.status || 422).json({ success: false, message: erro.message, erros: erro.problemas });
    }
    const sqlState = erro && (erro.original || erro.parent || {}).sqlState;
    if (sqlState === '45000') {
        return res.status(409).json({ success: false, message: (erro.original || erro.parent).sqlMessage || erro.message });
    }
    console.error(`[APONTAMENTO CONTROLLER] ${mensagemPadrao}:`, erro);
    return res.status(500).json({ success: false, message: `${mensagemPadrao}.`, error: erro && erro.message });
}

async function exigir(req, res, codigo) {
    if (await helper.verificarPermissao(codigo, req.userId)) return true;
    res.status(403).json({ success: false, message: permissaoPpcp.mensagem(codigo) });
    return false;
}

function naoEncontrada(res, codBarras) {
    return res.status(404).json({ success: false, message: codBarras ? `Operação ${codBarras} não encontrada.` : 'Registro não encontrado.' });
}

// Operação (código de barras) visível ao usuário (empresas liberadas); senão responde 404 e devolve null
async function contextoVisivel(req, res, codBarras) {
    const ctx = codBarras ? await servico.contexto({ codBarras }, { req }) : null;
    if (!ctx) naoEncontrada(res, codBarras);
    return ctx;
}

// Código de barras da operação de um registro (entrada, apontamento ou parada) gravado pelo ID
async function operacaoDoRegistro(tabela, colunaId, id) {
    const [rows] = await dbProducao.query(`SELECT LIG_ID_OPERACAO FROM ${tabela} WHERE ${colunaId} = ? LIMIT 1;`, { replacements: [id] });
    return rows && rows[0] ? String(rows[0].LIG_ID_OPERACAO || '').trim() : '';
}

// GET /apontamento/barras/:codBarras - equivalente de Tdm_operacao.PesquisarOperacao
// ?somente_localizar=1: só consulta, sem lançar a entrada automática (ex.: PPCP > Etiquetas, que usa o código para achar a OP)
module.exports.buscarPorCodigoBarras = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!codBarras) {
            return res.status(400).json({ success: false, message: 'Código de barras não informado.' });
        }

        const contexto = await servico.contexto({ codBarras }, { req });
        if (!contexto) return naoEncontrada(res, codBarras);

        // Entrada automática (ENTRADA_AUTOMATICA_PRODUCAO) na primeira leitura, como o desktop
        const somenteLocalizar = String((req.query || {}).somente_localizar || '') === '1';
        if (!somenteLocalizar && String(contexto.OP_SITUACAO || '').toUpperCase() !== 'E') {
            const criada = await servico.emTransacao(async (t) => {
                const p = await servico.parametros(t);
                const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
                return ctx ? servico.entradaAutomatica(ctx, p, t, { usuarioId: req.userId }) : null;
            });
            if (criada) {
                await servico.registrarAuditoria(req, contexto, { tabela: 'apontamento_entrada', registroId: criada.id, acao: 'I',
                    depois: { entrada: `${criada.codBarrasEntrada} (${Number(contexto.PRODUCAO_QTDE) || 0}, automática)` }, descricao: 'entrada automática' });
            }
        }

        let produtoDescricao = null;
        if (contexto.PRODUTO) {
            const [produtoRows] = await dbPublico.query(
                `SELECT DESCRICAO FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
                { replacements: [contexto.PRODUTO] }
            );
            produtoDescricao = produtoRows && produtoRows[0] ? produtoRows[0].DESCRICAO : null;
        }

        // Início e observação da operação (cronômetro "tempo decorrido" e aba Observações do Apontamento direto)
        const [cabecalho] = await dbProducao.query(
            `SELECT DATE_FORMAT(DATA_INICIO, '%Y-%m-%d') DATA_INICIO, TIME_FORMAT(HORA_INICIO, '%H:%i:%s') HORA_INICIO, OBSERVACAO
             FROM apontamento WHERE ID_REGISTRO = ? LIMIT 1;`,
            { replacements: [contexto.ID_REGISTRO] }
        );
        const cab = (cabecalho && cabecalho[0]) || {};
        const inicioValido = cab.DATA_INICIO && cab.DATA_INICIO > '1900-01-01';

        res.json({
            success: true,
            data: {
                id: helper.verificarCodificarPk(contexto.ID_REGISTRO),
                cod_barras: contexto.COD_BARRAS,
                situacao: contexto.SITUACAO,
                operacao_producao_id: contexto.OPERACAO_PRODUCAO_ID ? helper.verificarCodificarPk(contexto.OPERACAO_PRODUCAO_ID) : null,
                operacao_descricao: contexto.OPERACAO_DESCRICAO || null,
                prioridade: contexto.PRIORIDADE,
                lote: contexto.LOTE || null,
                op_encerrada: String(contexto.OP_SITUACAO || '').toUpperCase() === 'E',
                data_inicio: inicioValido ? cab.DATA_INICIO : null,
                hora_inicio: inicioValido ? cab.HORA_INICIO : null,
                observacao: cab.OBSERVACAO || '',
                tempo_previsto: contexto.TEMPO_PREV,
                tempo_gasto: contexto.TEMPO_GASTO,
                producao_id: helper.verificarCodificarPk(contexto.PRODUCAO),
                produto_id: helper.verificarCodificarPk(contexto.PRODUTO),
                produto_descricao: produtoDescricao,
                producao_quantidade: contexto.PRODUCAO_QTDE ? parseFloat(contexto.PRODUCAO_QTDE) : 0,
                filial: contexto.FILIAL,
                celula: {
                    id: helper.verificarCodificarPk(contexto.CELULA_COD),
                    nome: contexto.CELULA_NOME,
                    tipo: contexto.CELULA_TIPO,
                    terceirizada: contexto.CELULA_TIPO === 'E',
                    tempo_celula: contexto.TEMPO_CELULA,
                    informar_perda: contexto.INFORMAR_PERDA === 'S'
                },
                recurso: {
                    id: helper.verificarCodificarPk(contexto.RECURSO_COD),
                    nome: contexto.RECURSO_NOME
                }
            }
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao buscar operação');
    }
};

// GET /apontamento/rfid/:hex - leitura pelo RFID da ordem de produção (producoes.TAG). A OP é identificada pela tag
// e a operação apontada é a etapa cuja célula de trabalho é a do usuário logado (cad_vend.CELULA_TRABALHO); pelo código
// de barras (GET /barras/:codBarras) vale a célula da própria operação. Depois de achar a etapa, a resposta é a mesma
// da consulta por código de barras e o apontamento segue pelas mesmas rotas e regras.
module.exports.buscarPorRfid = async function (req, res) {
    try {
        const tagOp = require('./ordens_producao_tag');
        const tag = tagOp.normalizar(req.params.hex);
        if (!tag) {
            return res.status(422).json({ success: false, message: 'Tag inválida: use o código hexadecimal lido (4 a 64 caracteres).' });
        }
        if (!(await tagOp.temTag())) {
            return res.status(422).json({ success: false, message: tagOp.SEM_COLUNA_TAG });
        }

        const celula = await usuarioServico.celulaTrabalho(req);
        if (!celula) {
            return res.status(422).json({ success: false, message: 'O seu cadastro de usuário não tem célula de trabalho. Peça a um supervisor para informar a célula no seu cadastro.' });
        }

        const [ops] = await dbProducao.query(
            `SELECT CODIGO, TRIM(COD_PRODUCAO) COD_PRODUCAO FROM producoes WHERE UPPER(TRIM(TAG)) = ? ORDER BY CODIGO DESC LIMIT 1;`,
            { replacements: [tag] }
        );
        if (!ops || !ops.length) {
            return res.status(404).json({ success: false, message: `Nenhuma ordem de produção está vinculada à tag ${tag}.` });
        }
        const producao = ops[0];

        // Etapa da OP na célula do usuário: a primeira que ainda não terminou, na ordem de execução (services/ppcp/etapa_celula.js)
        const etapa = await etapaDaCelula(producao.CODIGO, celula.id);
        const nomeCelula = celula.nome || `célula ${celula.id}`;
        if (!etapa) {
            return res.status(404).json({ success: false, message: `A ordem de produção ${producao.CODIGO} não tem etapa na ${nomeCelula} (a célula do seu cadastro).` });
        }
        if (etapa.finalizada) {
            return res.status(422).json({ success: false, message: `Todas as etapas da ordem de produção ${producao.CODIGO} na ${nomeCelula} já estão finalizadas.` });
        }

        req.params.codBarras = etapa.cod_barras;
        return module.exports.buscarPorCodigoBarras(req, res);
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao buscar operação pelo RFID:', err);
        res.status(500).json({ success: false, message: 'Erro ao buscar operação pelo RFID.', error: err.message });
    }
};

// ===== Entradas (apontamento_entrada) =====

module.exports.listarEntradas = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!(await contextoVisivel(req, res, codBarras))) return;
        const [rows] = await dbProducao.query(
            `SELECT ID_ENTRADA, QUANTIDADE, DATA_ENTRADA, HORA_ENTRADA, COD_FORNECEDOR, COD_BARRAS_ENTRADA
             FROM apontamento_entrada
             WHERE LIG_ID_OPERACAO = ?
             ORDER BY DATA_ENTRADA DESC, HORA_ENTRADA ASC;`,
            { replacements: [codBarras] }
        );

        const fornecedoresMap = await mapearFornecedores(rows, 'COD_FORNECEDOR');

        const data = (rows || []).map(r => ({
            id: helper.verificarCodificarPk(r.ID_ENTRADA),
            quantidade: parseFloat(r.QUANTIDADE),
            data_entrada: r.DATA_ENTRADA,
            hora_entrada: r.HORA_ENTRADA,
            fornecedor_id: r.COD_FORNECEDOR ? helper.verificarCodificarPk(r.COD_FORNECEDOR) : null,
            fornecedor_nome: fornecedoresMap[r.COD_FORNECEDOR] || null,
            cod_barras_entrada: r.COD_BARRAS_ENTRADA
        }));

        res.json({ success: true, data });
    } catch (err) {
        responderErro(res, err, 'Erro ao listar entradas');
    }
};

module.exports.criarEntrada = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const quantidade = parseFloat(req.body.quantidade);
        // COD_FORNECEDOR não aceita NULL na tabela (igual ao desktop, que sempre grava 0 quando não há fornecedor).
        const fornecedorId = req.body.fornecedor_id ? Number(ID(req.body.fornecedor_id)) || 0 : 0;

        if (!codBarras || !quantidade || quantidade <= 0) {
            return res.status(400).json({ success: false, message: 'Quantidade inválida.' });
        }

        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            const p = await servico.parametros(t);
            return { ctx, ...(await servico.criarEntrada(ctx, { quantidade, fornecedorId, usuarioId: req.userId }, p, t)) };
        });

        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_entrada', registroId: r.id, acao: 'I',
            depois: { entrada: `${r.codBarrasEntrada} (${quantidade}${fornecedorId ? `, fornecedor ${fornecedorId}` : ''})` } });
        if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'entrada' });

        res.json({
            success: true,
            message: 'Entrada registrada com sucesso.',
            data: { id: helper.verificarCodificarPk(r.id), cod_barras_entrada: r.codBarrasEntrada }
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao registrar entrada');
    }
};

module.exports.excluirEntrada = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.09'))) return;

        const id = Number(ID(req.params.id)) || 0;
        const ctx = await contextoVisivel(req, res, await operacaoDoRegistro('apontamento_entrada', 'ID_ENTRADA', id));
        if (!ctx) return;
        const antes = await servico.emTransacao((t) => servico.excluirEntrada(id, t));
        await servico.registrarAuditoria(req, ctx, { tabela: 'apontamento_entrada', registroId: id, acao: 'E',
            antes: { entrada: `${antes.cod_barras_entrada} (${Number(antes.quantidade) || 0})` } });

        res.json({ success: true, message: 'Entrada removida com sucesso.' });
    } catch (err) {
        responderErro(res, err, 'Erro ao excluir entrada');
    }
};

// ===== Apontamentos de tempo (apontamento_detalhe) =====

module.exports.listarApontamentos = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!(await contextoVisivel(req, res, codBarras))) return;
        const [rows] = await dbProducao.query(
            `SELECT ID_APONTAMENTO, DATA_INICIO, HORA_INICIO, DATA_FIM, HORA_FIM,
                    PRODUZIDO, PERDIDO, COD_FORNECEDOR, COD_BARRAS_APONTAMENTO, COD_BARRAS_ENTRADA
             FROM apontamento_detalhe
             WHERE LIG_ID_OPERACAO = ?
             ORDER BY DATA_INICIO, HORA_INICIO ASC;`,
            { replacements: [codBarras] }
        );

        const fornecedoresMap = await mapearFornecedores(rows, 'COD_FORNECEDOR');

        const data = (rows || []).map(r => ({
            id: helper.verificarCodificarPk(r.ID_APONTAMENTO),
            data_inicio: r.DATA_INICIO,
            hora_inicio: r.HORA_INICIO,
            data_fim: r.DATA_FIM,
            hora_fim: r.HORA_FIM,
            produzido: parseFloat(r.PRODUZIDO || 0),
            perdido: parseFloat(r.PERDIDO || 0),
            fornecedor_id: r.COD_FORNECEDOR ? helper.verificarCodificarPk(r.COD_FORNECEDOR) : null,
            fornecedor_nome: fornecedoresMap[r.COD_FORNECEDOR] || null,
            cod_barras_apontamento: r.COD_BARRAS_APONTAMENTO,
            cod_barras_entrada: r.COD_BARRAS_ENTRADA,
            em_andamento: !r.DATA_FIM || !r.HORA_FIM
        }));

        res.json({ success: true, data });
    } catch (err) {
        responderErro(res, err, 'Erro ao listar apontamentos');
    }
};

module.exports.iniciarApontamento = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            const p = await servico.parametros(t);
            return { ctx, ...(await servico.iniciar(ctx, { codBarrasEntrada: req.body.cod_barras_entrada || null, usuarioId: req.userId }, p, t)) };
        });

        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_detalhe', registroId: r.id, acao: 'I', depois: { apontamento: 'iniciado' } });
        if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'início' });

        res.json({
            success: true,
            message: 'Apontamento iniciado com sucesso.',
            data: { id: helper.verificarCodificarPk(r.id) }
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao iniciar apontamento');
    }
};

module.exports.finalizarApontamento = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const idApontamento = Number(ID(req.params.id)) || 0;
        const produzido = parseFloat(req.body.produzido || 0) || 0;
        const perdido = parseFloat(req.body.perdido || 0) || 0;
        // COD_FORNECEDOR não aceita NULL na tabela (igual ao desktop, que sempre grava 0 quando não há fornecedor).
        const fornecedorId = req.body.fornecedor_id ? Number(ID(req.body.fornecedor_id)) || 0 : 0;

        if (produzido <= 0 && perdido <= 0) {
            return res.status(400).json({ success: false, message: 'Atenção, você não informou nenhuma quantidade. Verifique!' });
        }

        const r = await servico.emTransacao(async (t) => {
            const detalhe = await servico.lerDetalhe(idApontamento, t, true);
            if (!detalhe) throw new servico.ErroApontamento(404, 'Apontamento não encontrado.');
            const ctx = await servico.contexto({ codBarras: detalhe.cod_barras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${detalhe.cod_barras} não encontrada.`);
            const p = await servico.parametros(t);
            // A transição final da situação (continuar "EM ANDAMENTO" para novo apontamento ou "FINALIZADO") é decidida
            // pela tela, como o botão "Gravar" do desktop, que só finaliza a operação quando o operador confirma.
            const fim = await servico.finalizarApontamento(ctx, detalhe, {
                produzido, perdido, fornecedorId, codBarrasEntrada: req.body.cod_barras_entrada || null,
                finalizarOperacao: req.body.finalizar_operacao === true, usuarioId: req.userId,
            }, p, t);
            return { ctx, detalhe, p, ...fim };
        });

        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_detalhe', registroId: idApontamento, acao: 'A',
            antes: { produzido: r.detalhe.produzido, perdido: r.detalhe.perdido, apontamento: 'em andamento' },
            depois: { produzido, perdido, apontamento: `finalizado ${r.codBarrasApontamento}` },
            descricao: r.contaPagar && r.contaPagar.gerada ? `conta a pagar ${r.contaPagar.codigo} gerada (${r.contaPagar.valor})` : '' });
        if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'fim' });
        await auditarCascata(req, r.ctx, r.cascata);

        const opEncerrada = r.situacao ? await servico.encerrarOpSeUltima(r.ctx.PRODUCAO, r.p, req) : null;
        res.json({
            success: true,
            message: 'Apontamento finalizado com sucesso.',
            op_encerrada: opEncerrada,
            data: { id: helper.verificarCodificarPk(idApontamento), cod_barras_apontamento: r.codBarrasApontamento },
            conta_pagar: r.contaPagar
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao finalizar apontamento');
    }
};

// Log das operações que a cascata (próxima automática / encerra anteriores) mudou
async function auditarCascata(req, ctx, cascata) {
    if (!cascata) return;
    if (cascata.iniciada) {
        await servico.registrarAuditoria(req, { ...ctx, COD_BARRAS: cascata.iniciada.cod_barras }, { registroId: cascata.iniciada.id,
            antes: { situacao: servico.nomeSituacao(cascata.iniciada.de) }, depois: { situacao: servico.nomeSituacao('EM ANDAMENTO') }, descricao: 'próxima operação iniciada automaticamente' });
    }
    for (const f of cascata.finalizadas || []) {
        await servico.registrarAuditoria(req, { ...ctx, COD_BARRAS: f.cod_barras }, { registroId: f.id,
            antes: { situacao: servico.nomeSituacao(f.de) }, depois: { situacao: servico.nomeSituacao('FINALIZADO') }, descricao: 'operação anterior finalizada automaticamente' });
    }
}
module.exports.auditarCascata = auditarCascata;

module.exports.excluirApontamento = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.09'))) return;

        const id = Number(ID(req.params.id)) || 0;
        const ctx = await contextoVisivel(req, res, await operacaoDoRegistro('apontamento_detalhe', 'ID_APONTAMENTO', id));
        if (!ctx) return;
        const confirmar = !!(req.body && req.body.confirmarExclusaoContaPagar === true);
        const antes = await servico.emTransacao((t) => servico.excluirApontamento(id, { confirmarContaPagar: confirmar }, t));

        await servico.registrarAuditoria(req, ctx, { tabela: 'apontamento_detalhe', registroId: id, acao: 'E',
            antes: { produzido: antes.produzido, perdido: antes.perdido, apontamento: antes.cod_barras_apontamento || 'em andamento' },
            descricao: antes.contas_excluidas.length ? `conta(s) a pagar excluída(s): ${antes.contas_excluidas.join(', ')}` : '' });

        res.json({ success: true, message: 'Apontamento removido com sucesso.' });
    } catch (err) {
        responderErro(res, err, 'Erro ao excluir apontamento');
    }
};

// POST /apontamento/:codBarras/apontamentos/manual - apontamento manual com início e término informados (400.11)
module.exports.apontamentoManual = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.11'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const b = req.body || {};
        const produzido = parseFloat(b.produzido || 0) || 0;
        const perdido = parseFloat(b.perdido || 0) || 0;
        const fornecedorId = b.fornecedor_id ? Number(ID(b.fornecedor_id)) || 0 : 0;

        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            const p = await servico.parametros(t);
            return { ctx, ...(await servico.apontamentoManual(ctx, {
                dataInicio: b.data_inicio, horaInicio: b.hora_inicio, dataFim: b.data_fim, horaFim: b.hora_fim,
                produzido, perdido, fornecedorId, codBarrasEntrada: b.cod_barras_entrada || null, usuarioId: req.userId,
            }, p, t)) };
        });

        const periodo = `${b.data_inicio} ${b.hora_inicio} a ${b.data_fim} ${b.hora_fim}`;
        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_detalhe', registroId: r.id, acao: 'I',
            depois: { produzido, perdido, apontamento: `manual ${r.codBarrasApontamento} (${periodo})` },
            descricao: r.contaPagar && r.contaPagar.gerada ? `conta a pagar ${r.contaPagar.codigo} gerada (${r.contaPagar.valor})` : '' });
        // Também no log da operação, para o histórico do Apontamento direto mostrar o apontamento manual
        await servico.registrarAuditoria(req, r.ctx, { acao: 'A', antes: { apontamento: '' },
            depois: { apontamento: `manual ${r.codBarrasApontamento}: ${periodo}; produzido ${produzido}; perdido ${perdido}` }, descricao: 'apontamento manual' });
        if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'apontamento manual' });

        res.json({
            success: true,
            message: 'Apontamento manual registrado com sucesso.',
            data: { id: helper.verificarCodificarPk(r.id), cod_barras_apontamento: r.codBarrasApontamento },
            conta_pagar: r.contaPagar
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao registrar o apontamento manual');
    }
};

// POST /apontamento/:codBarras/finalizar - finaliza a operação sem apontamento aberto (F10 "Gravar" do desktop, 400.10)
module.exports.finalizarOperacao = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            const p = await servico.parametros(t);
            return { ctx, p, ...(await servico.finalizarOperacao(ctx, p, t, { usuarioId: req.userId })) };
        });

        await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) },
            descricao: `operação finalizada${r.pausasFechadas ? `; ${r.pausasFechadas} pausa(s) encerrada(s)` : ''}` });
        await auditarCascata(req, r.ctx, r.cascata);

        const opEncerrada = await servico.encerrarOpSeUltima(r.ctx.PRODUCAO, r.p, req);
        res.json({ success: true, message: 'Operação finalizada com sucesso.', op_encerrada: opEncerrada });
    } catch (err) {
        responderErro(res, err, 'Erro ao finalizar a operação');
    }
};

// PUT /apontamento/:codBarras/observacao - observação da operação (F9 do desktop, 400.10)
module.exports.gravarObservacao = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const texto = String((req.body && req.body.observacao) || '').replace(/\s+$/, '');
        if (texto.length > 5000) {
            return res.status(422).json({ success: false, message: 'A observação pode ter até 5.000 caracteres.', erros: ['observacao'] });
        }
        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            return { ctx, antes: await servico.gravarObservacao(ctx, texto, t) };
        });
        if (r.antes !== texto) {
            await servico.registrarAuditoria(req, r.ctx, { antes: { observacao: r.antes }, depois: { observacao: texto }, descricao: 'observação' });
        }
        res.json({ success: true, message: 'Observação gravada.' });
    } catch (err) {
        responderErro(res, err, 'Erro ao gravar a observação');
    }
};

// ===== Paradas (apontamento_parada) =====

module.exports.listarParadas = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!(await contextoVisivel(req, res, codBarras))) return;
        const [rows] = await dbProducao.query(
            `SELECT ID_PARADA, LIG_ID_STATUS, DATA_INICIO, HORA_INICIO, HORA_FIM
             FROM apontamento_parada
             WHERE LIG_ID_OPERACAO = ?
             ORDER BY ID_PARADA DESC;`,
            { replacements: [codBarras] }
        );

        const motivoIds = [...new Set((rows || []).map(r => r.LIG_ID_STATUS).filter(Boolean))];
        let motivosMap = {};
        if (motivoIds.length > 0) {
            const [motivos] = await dbPublico.query(
                `SELECT CODIGO, DESCRICAO, COR FROM cad_status WHERE CODIGO IN (?);`,
                { replacements: [motivoIds] }
            );
            (motivos || []).forEach(m => { motivosMap[m.CODIGO] = m; });
        }

        const data = (rows || []).map(r => ({
            id: helper.verificarCodificarPk(r.ID_PARADA),
            motivo_id: r.LIG_ID_STATUS ? helper.verificarCodificarPk(r.LIG_ID_STATUS) : null,
            motivo_descricao: motivosMap[r.LIG_ID_STATUS] ? motivosMap[r.LIG_ID_STATUS].DESCRICAO : null,
            motivo_cor: motivosMap[r.LIG_ID_STATUS] ? motivosMap[r.LIG_ID_STATUS].COR : null,
            data_inicio: r.DATA_INICIO,
            hora_inicio: r.HORA_INICIO,
            hora_fim: r.HORA_FIM,
            em_andamento: !r.HORA_FIM
        }));

        res.json({ success: true, data });
    } catch (err) {
        responderErro(res, err, 'Erro ao listar paradas');
    }
};

module.exports.criarParada = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const codBarras = String(req.params.codBarras || '').trim();
        const motivoId = req.body.motivo_id ? Number(ID(req.body.motivo_id)) || 0 : 0;
        if (!motivoId) {
            return res.status(400).json({ success: false, message: 'Atenção, você não selecionou um motivo. Verifique!' });
        }

        const r = await servico.emTransacao(async (t) => {
            const ctx = await servico.contexto({ codBarras }, { req, t, travar: true });
            if (!ctx) throw new servico.ErroApontamento(404, `Operação ${codBarras} não encontrada.`);
            return { ctx, ...(await servico.pausar(ctx, { motivoId, usuarioId: req.userId }, t)) };
        });

        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_parada', registroId: r.id, acao: 'I', depois: { parada: `motivo ${motivoId}` } });
        await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'pausa' });

        res.json({
            success: true,
            message: 'Parada registrada com sucesso.',
            data: { id: helper.verificarCodificarPk(r.id) }
        });
    } catch (err) {
        responderErro(res, err, 'Erro ao registrar parada');
    }
};

module.exports.finalizarParada = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.10'))) return;

        const id = Number(ID(req.params.id)) || 0;
        if (!(await contextoVisivel(req, res, await operacaoDoRegistro('apontamento_parada', 'ID_PARADA', id)))) return;
        const r = await servico.emTransacao((t) => servico.retomar(id, { req }, t));

        if (r.ctx) {
            await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_parada', registroId: id, acao: 'A', antes: { parada: 'em andamento' }, depois: { parada: 'finalizada' } });
            if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'retomada' });
        }

        res.json({ success: true, message: 'Parada finalizada com sucesso.' });
    } catch (err) {
        responderErro(res, err, 'Erro ao finalizar parada');
    }
};

// DELETE /apontamento/paradas/:id - exclui uma pausa lançada por engano (400.09); a pausa aberta devolve a operação para em andamento
module.exports.excluirParada = async function (req, res) {
    try {
        if (!(await exigir(req, res, '400.09'))) return;

        const id = Number(ID(req.params.id)) || 0;
        if (!(await contextoVisivel(req, res, await operacaoDoRegistro('apontamento_parada', 'ID_PARADA', id)))) return;
        const r = await servico.emTransacao((t) => servico.excluirParada(id, { req }, t));

        const p = r.parada;
        const hora = (h) => String(h || '').slice(0, 5);
        const periodo = `${p.data_inicio || ''} ${hora(p.hora_inicio)}${p.aberta ? ', em andamento' : ` a ${hora(p.hora_fim)}`}`.trim();
        await servico.registrarAuditoria(req, r.ctx, { tabela: 'apontamento_parada', registroId: id, acao: 'E', antes: { parada: `${p.motivo || 'sem motivo'} (${periodo})` } });
        if (r.situacao) await servico.registrarAuditoria(req, r.ctx, { antes: { situacao: servico.nomeSituacao(r.situacao.de) }, depois: { situacao: servico.nomeSituacao(r.situacao.para) }, descricao: 'pausa excluída' });

        res.json({ success: true, message: r.situacao ? 'Pausa excluída: a operação voltou para em andamento.' : 'Pausa excluída com sucesso.', situacao: r.ctx.SITUACAO });
    } catch (err) {
        responderErro(res, err, 'Erro ao excluir a pausa');
    }
};

// GET /status?mostrar_motivo_pausa=1 - lookup de motivos de pausa (cad_status, sq_publico)
module.exports.listarMotivosParada = async function (req, res) {
    try {
        const [rows] = await dbPublico.query(
            `SELECT CODIGO, DESCRICAO, COR FROM cad_status WHERE MOSTRAR_MOTIVO_PAUSA = 'True' AND SITUACAO = 'True' ORDER BY DESCRICAO ASC;`
        );

        const data = (rows || []).map(r => ({
            id: helper.verificarCodificarPk(r.CODIGO),
            descricao: r.DESCRICAO,
            cor: r.COR
        }));

        res.json({ success: true, data });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao listar motivos de parada:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar motivos de parada.', error: err.message });
    }
};

// Mapeia codigo->razao_social de uma lista de linhas raw que possuem um campo de fornecedor.
async function mapearFornecedores(rows, campo) {
    const ids = [...new Set((rows || []).map(r => r[campo]).filter(Boolean))];
    if (ids.length === 0) return {};

    const fornecedores = await Fornecedor.findAll({
        where: { codigo: { [Op.in]: ids } },
        attributes: ['codigo', 'razao_social'],
        raw: true
    });

    const map = {};
    fornecedores.forEach(f => { map[f.codigo] = f.razao_social; });
    return map;
}

// ===== Histórico completo da operação =====

// Partes do histórico: a operação (tabela apontamento) e o que pertence a ela; o nome da parte aparece na tela
const PARTES_HISTORICO = [
    { tabela: 'apontamento_entrada', parte: 'Entrada', coluna: 'ID_ENTRADA' },
    { tabela: 'apontamento_detalhe', parte: 'Apontamento', coluna: 'ID_APONTAMENTO' },
    { tabela: 'apontamento_parada', parte: 'Pausa', coluna: 'ID_PARADA' },
];

/**
 * GET /apontamento/:codBarras/historico?offset=&limit= - seção "Histórico de alterações" do Apontamento direto:
 * tudo o que aconteceu com a operação (situação, observação, recurso, célula, entradas, apontamentos e pausas),
 * numa lista só. As partes vêm do banco: registros que ainda existem (pelo código) e os já excluídos pelo resumo
 * que a auditoria grava em toda linha ("(OP <n>; operação <código de barras>...", ver servico.registrarAuditoria).
 * Permissão do Log de usuário (065.01, conferida em log_alteracao); operação de empresa não liberada responde 404.
 */
module.exports.historico = async function (req, res) {
    try {
        const ctx = await contextoVisivel(req, res, String(req.params.codBarras || '').trim());
        if (!ctx) return;
        const codBarras = String(ctx.COD_BARRAS || '').trim();

        const [operacoes] = await dbProducao.query(
            'SELECT ID_REGISTRO id FROM apontamento WHERE COD_BARRAS = ? AND PRODUCAO = ?;', { replacements: [codBarras, ctx.PRODUCAO] });
        const ids = (operacoes || []).map((r) => r.id).concat(ctx.ID_REGISTRO);

        // Texto que registrarAuditoria grava no resumo das linhas desta operação (seguido de ")" ou de "; ")
        const prefixo = `(OP ${ctx.PRODUCAO}; operação ${codBarras}`;
        const partes = [{ tabela: 'apontamento', parte: 'Operação', ids }];
        for (const p of PARTES_HISTORICO) {
            const [linhas] = await dbProducao.query(`SELECT ${p.coluna} id FROM ${p.tabela} WHERE LIG_ID_OPERACAO = ?;`, { replacements: [codBarras] });
            partes.push({ tabela: p.tabela, parte: p.parte, comCodigo: true, ids: (linhas || []).map((r) => r.id), resumos: [`${prefixo})`, `${prefixo}; `] });
        }

        await require('../geral/log_alteracao').historicoAgrupado(req, res, partes);
    } catch (err) {
        responderErro(res, err, 'Erro ao consultar o histórico da operação');
    }
};
