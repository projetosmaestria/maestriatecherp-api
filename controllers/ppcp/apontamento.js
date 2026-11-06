const permissaoPpcp = require('../../middlewares/permissao_ppcp');
const visibilidade = require('../../utils/visibilidade_producao');
const Op = require('sequelize').Op;
const dbProducao = require('../../databases/sq_producao');
const dbPublico = require('../../databases/sq_publico');
const dbPrincipal = require('../../databases/sq_principal');
const dbFinanceiro = require('../../databases/sq_financeiro');
const Fornecedor = require('../../models/compra/fornecedor');
const helper = require('../../utils/helper.util');
const ordensProducaoController = require('./ordens_producao');
const usuarioServico = require('../../services/usuario');

/**
 * Controller do apontamento de produção no chão de fábrica (equivalente web de
 * u_cadastrooperacao.pas / u_dm_operacao.pas do SAX desktop).
 * Tabelas (banco sq_producao, salvo indicação contrária):
 *   apontamento          - cabeçalho 1:1 com operacao_producao (situação atual da operação)
 *   apontamento_detalhe  - histórico de apontamentos de tempo (início/fim, produzido, perdido)
 *   apontamento_entrada  - entradas de material/terceirização (quantidade, fornecedor)
 *   apontamento_parada   - pausas, vinculadas a cad_status (sq_publico)
 * Parâmetros de sistema (tabela "parametros", sq_principal) e permissões (tabela
 * "permissoes", sq_principal) são os mesmos já usados pelo SAX desktop - não duplicar aqui.
 */

// Monta o código de barras filho (entrada=1, apontamento=2), igual ao Espacos()+RightStr() do Delphi.
// Espacos(IntToStr(ID), 6, 'D', '0') preenche à esquerda com '0' e depois corta para os 6 chars
// mais à direita - ou seja, IDs com mais de 6 dígitos são truncados, não apenas preenchidos.
function montarCodigoBarrasFilho(codBarrasOperacao, sufixo, id) {
    const base = String(codBarrasOperacao || '').slice(-6);
    const idPadded = String(id).padStart(6, '0').slice(-6);
    return `${base}${sufixo}${idPadded}`;
}

// Parâmetros globais de produção (CAD.ZCAD_PARA* no desktop) - tabela única, sem filtro.
async function buscarParametros() {
    const [rows] = await dbPrincipal.query(
        `SELECT APONTA_MAIS_QUE_OP, ENTRADA_AUTOMATICA_PRODUCAO, ENTRADA_AUTO_CODIGO_BARRA, GERAR_CONTA_PAGAR_APONTAMENTO,
                PROXIMA_OPERACAO_AUTOMATICA, ENCERRA_OPERACAO_ANTERIOR, FATURAR_ENCERRAR_FINALIZAR_OP
         FROM parametros LIMIT 1;`
    );
    return rows && rows[0] ? rows[0] : {};
}

// Dados da operação (apontamento + operacao_producao + producoes + célula + recurso) pelo código de barras.
// Com o req, só operações de OPs das empresas liberadas para o usuário (as demais respondem como não encontradas).
async function buscarContextoOperacao(codBarras, req = null) {
    const empresas = req ? await visibilidade.condicao(req, 'p') : '';
    const [rows] = await dbProducao.query(
        `SELECT
            a.ID_REGISTRO, a.COD_BARRAS, a.OPERACAO_PRODUCAO_ID, a.SITUACAO, a.TEMPO_PREV, a.TEMPO_GASTO, a.PRODUCAO,
            op.OPERACAO, op.COD_CELULA_TER, op.COD_RECURSO,
            p.PRODUTO, p.QUANTIDADE AS PRODUCAO_QTDE, p.FILIAL,
            c.CODIGO AS CELULA_COD, c.NOME AS CELULA_NOME, c.TIPO AS CELULA_TIPO, c.TEMPO_CELULA, c.INFORMAR_PERDA,
            r.CODIGO AS RECURSO_COD, r.NOME AS RECURSO_NOME
         FROM apontamento a
         LEFT JOIN operacao_producao op ON (op.ID = a.OPERACAO_PRODUCAO_ID)
         LEFT JOIN producoes p ON (p.CODIGO = a.PRODUCAO)
         LEFT JOIN celulas_trab c ON (c.CODIGO = op.COD_CELULA_TER)
         LEFT JOIN recursos r ON (r.CODIGO = op.COD_RECURSO)
         WHERE a.COD_BARRAS = ? ${empresas}
         LIMIT 1;`,
        { replacements: [codBarras] }
    );
    return rows && rows[0] ? rows[0] : null;
}

// Operação (código de barras) de uma OP de empresa não liberada: responde 404 e devolve false.
async function operacaoVisivel(req, res, codBarras) {
    if (codBarras && await buscarContextoOperacao(codBarras, req)) return true;
    res.status(404).json({ success: false, message: codBarras ? `Operação ${codBarras} não encontrada.` : 'Registro não encontrado.' });
    return false;
}

// Código de barras da operação de um registro (entrada, apontamento ou parada) gravado pelo ID
async function operacaoDoRegistro(tabela, colunaId, id) {
    const [rows] = await dbProducao.query(`SELECT LIG_ID_OPERACAO FROM ${tabela} WHERE ${colunaId} = ? LIMIT 1;`, { replacements: [id] });
    return rows && rows[0] ? String(rows[0].LIG_ID_OPERACAO || '') : '';
}

// Replica Tdm_operacao.AdicionarEntradaAuto do SAX desktop: na primeira bipagem da operação,
// se o parâmetro ENTRADA_AUTOMATICA_PRODUCAO estiver ligado e ainda não houver nenhuma entrada
// registrada, cria automaticamente uma entrada com a quantidade total da OP - isso evita que o
// operador precise lançar manualmente a entrada antes de poder apontar produção. Diferente do
// desktop, não exige também a ausência de apontamento: etapas avançadas automaticamente pela
// cascata de encerramento (aplicarEncerramentoAutomatico) já nascem com um apontamento zerado,
// e ainda assim precisam da entrada para a validação de quantidade funcionar.
async function autoCriarEntradaSeNecessario(codBarras, contexto, parametros) {
    if (parametros.ENTRADA_AUTOMATICA_PRODUCAO !== 'True') return;

    const [entradaRows] = await dbProducao.query(
        `SELECT ID_ENTRADA FROM apontamento_entrada WHERE LIG_ID_OPERACAO = ? LIMIT 1;`,
        { replacements: [codBarras] }
    );
    if (entradaRows && entradaRows.length > 0) return;

    const quantidade = parseFloat(contexto.PRODUCAO_QTDE) || 0;
    if (!quantidade) return;

    const [idEntrada] = await dbProducao.query(
        `INSERT INTO apontamento_entrada (LIG_ID_OPERACAO, QUANTIDADE, DATA_ENTRADA, HORA_ENTRADA)
         VALUES (?, ?, CURDATE(), CURTIME());`,
        { replacements: [codBarras, quantidade] }
    );

    const codBarrasEntrada = montarCodigoBarrasFilho(codBarras, '1', idEntrada);
    await dbProducao.query(
        `UPDATE apontamento_entrada SET COD_BARRAS_ENTRADA = ? WHERE ID_ENTRADA = ?;`,
        { replacements: [codBarrasEntrada, idEntrada] }
    );
}

// Replica proximaOperacaoAutomatica + encerraOperacaoAutomatica (FuncoesPCP.pas) do SAX desktop:
// quando uma operação vira "FINALIZADO" (e não já estava finalizada antes), e o parâmetro
// PROXIMA_OPERACAO_AUTOMATICA está ligado, avança a PRÓXIMA etapa da mesma OP (mesma PRODUCAO,
// PRIORIDADE+1) para "EM ANDAMENTO" e cria um apontamento zerado marcando o início dela. Em
// seguida, se ENCERRA_OPERACAO_ANTERIOR também estiver ligado, força o encerramento de TODAS as
// etapas anteriores da mesma OP (PRIORIDADE menor) que ainda não estavam finalizadas - mesmo que
// nunca tenham sido iniciadas ou estejam pausadas. O encerramento das anteriores só roda se o
// avanço automático também estiver ligado (mesmo aninhamento do Delphi).
async function aplicarEncerramentoAutomatico(idRegistro, situacaoAnterior, parametros) {
    if (parametros.PROXIMA_OPERACAO_AUTOMATICA !== 'S') return;
    if (situacaoAnterior === 'FINALIZADO') return;

    const [rows] = await dbProducao.query(
        `SELECT SITUACAO, PRODUCAO, PRIORIDADE FROM apontamento WHERE ID_REGISTRO = ? LIMIT 1;`,
        { replacements: [idRegistro] }
    );
    const atual = rows && rows[0] ? rows[0] : null;
    if (!atual || atual.SITUACAO !== 'FINALIZADO') return;

    const producaoId = atual.PRODUCAO;
    const prioridade = atual.PRIORIDADE;

    await dbProducao.query(
        `UPDATE apontamento SET SITUACAO = 'EM ANDAMENTO', DATA_INICIO = CURDATE(), HORA_INICIO = CURTIME()
         WHERE PRODUCAO = ? AND PRIORIDADE = ? AND SITUACAO <> 'FINALIZADO';`,
        { replacements: [producaoId, prioridade + 1] }
    );

    const [proximaRows] = await dbProducao.query(
        `SELECT COD_BARRAS FROM apontamento WHERE PRODUCAO = ? AND PRIORIDADE = ? AND SITUACAO = 'EM ANDAMENTO' LIMIT 1;`,
        { replacements: [producaoId, prioridade + 1] }
    );
    if (proximaRows && proximaRows.length > 0) {
        await dbProducao.query(
            `INSERT INTO apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_CADASTRO, PRODUZIDO, PERDIDO)
             VALUES (?, CURDATE(), CURTIME(), CURDATE(), 0, 0);`,
            { replacements: [proximaRows[0].COD_BARRAS] }
        );
    }

    if (parametros.ENCERRA_OPERACAO_ANTERIOR === 'S') {
        await dbProducao.query(
            `UPDATE apontamento SET SITUACAO = 'FINALIZADO'
             WHERE PRODUCAO = ? AND PRIORIDADE <= ? AND SITUACAO <> 'FINALIZADO';`,
            { replacements: [producaoId, prioridade - 1] }
        );
    }
}

// Equivalente web de Tdm_operacao.VerificarTotalOperacaoFinalizada + EncerrarProducao: quando a
// etapa finalizada é a ÚLTIMA pendente da OP (todas as linhas de "apontamento" dessa PRODUCAO já
// estão FINALIZADO) e o parâmetro FATURAR_ENCERRAR_FINALIZAR_OP está em 'S', encerra a produção
// automaticamente (mesma rotina de ordens_producao.encerrarProducaoCore, usada também pelo botão
// manual "Encerrar" do SAX desktop). Falhas aqui não devem impedir a resposta do apontamento que
// já foi gravado com sucesso - só loga o erro.
async function finalizarOpSeUltimaEtapa(producaoId, parametros, req = null) {
    if (parametros.FATURAR_ENCERRAR_FINALIZAR_OP !== 'S') return null;

    const [rows] = await dbProducao.query(
        `SELECT COUNT(*) AS TOTAL, SUM(SITUACAO = 'FINALIZADO') AS FINALIZADAS FROM apontamento WHERE PRODUCAO = ?;`,
        { replacements: [producaoId] }
    );
    const info = rows && rows[0] ? rows[0] : null;
    if (!info || parseInt(info.TOTAL) === 0 || parseInt(info.TOTAL) !== parseInt(info.FINALIZADAS)) {
        return null;
    }

    try {
        // Mesma rotina do Encerrar da tela Ordens de produção (ajuste de empenho gravado, entrada do produto acabado,
        // baixa dos componentes, transação única); o req vai para a auditoria
        const resultado = await ordensProducaoController.encerrarProducaoCore(producaoId, { req });
        if (!resultado.sucesso) {
            console.warn(`[APONTAMENTO CONTROLLER] Última etapa da produção ${producaoId} finalizada, mas o encerramento automático da OP não foi aplicado: ${resultado.mensagem}`);
        }
        return resultado;
    } catch (err) {
        console.error(`[APONTAMENTO CONTROLLER] Erro ao encerrar automaticamente a produção ${producaoId} após finalizar a última etapa:`, err);
        return null;
    }
}

// Valor da unidade produzida: primeiro em operacoes_fornecedor (acordo específico do fornecedor,
// sq_principal, join com itemoperacao em sq_producao), senão cad_prod.VALOR_UNIDADE_PRODUZIDA (sq_publico).
async function buscarValorUnidadeProduzida(codigoProduto, operacaoId, fornecedorId) {
    if (fornecedorId && operacaoId) {
        const [itensRows] = await dbProducao.query(
            `SELECT CODIGO FROM itemoperacao WHERE OPERACAO = ?;`,
            { replacements: [operacaoId] }
        );
        const itemIds = (itensRows || []).map(r => r.CODIGO);
        if (itemIds.length > 0) {
            const [rows] = await dbPrincipal.query(
                `SELECT VALOR_UNIDADE_PRODUZIDA FROM operacoes_fornecedor WHERE LIG_ID_FORNECEDOR = ? AND LIG_ID_ITEM_OPERACAO IN (?) LIMIT 1;`,
                { replacements: [fornecedorId, itemIds] }
            );
            if (rows && rows.length > 0 && rows[0].VALOR_UNIDADE_PRODUZIDA) {
                return parseFloat(rows[0].VALOR_UNIDADE_PRODUZIDA);
            }
        }
    }

    const [produtoRows] = await dbPublico.query(
        `SELECT VALOR_UNIDADE_PRODUZIDA FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
        { replacements: [codigoProduto] }
    );
    return produtoRows && produtoRows[0] ? (parseFloat(produtoRows[0].VALOR_UNIDADE_PRODUZIDA) || 0) : 0;
}

async function buscarRecPadraoFilial(filialId) {
    const [rows] = await dbPrincipal.query(
        `SELECT REC_PADRAO FROM empresas WHERE FILIAL = ? LIMIT 1;`,
        { replacements: [filialId || 1] }
    );
    return rows && rows[0] ? (rows[0].REC_PADRAO || 0) : 0;
}

// Replica Tdm_operacao.GerarContaPagar do SAX desktop: gera conta a pagar para o fornecedor quando a
// célula de trabalho é terceirizada (TIPO = 'E'), respeitando GERAR_CONTA_PAGAR_APONTAMENTO
// ('N' = não gera, 'A' = gera automático em ct_pagar, 'I' = devolve dados para lançamento manual).
async function gerarContaPagarApontamento({ idApontamento, contexto, fornecedorId, produzido, parametros }) {
    const modoGeracao = parametros.GERAR_CONTA_PAGAR_APONTAMENTO;
    if (!modoGeracao || modoGeracao === 'N') {
        return { gerada: false };
    }

    const valorUnidade = await buscarValorUnidadeProduzida(contexto.PRODUTO, contexto.OPERACAO, fornecedorId);
    const valorTotal = Math.round(valorUnidade * produzido * 100) / 100;

    if (!valorTotal) {
        return { gerada: false, motivo: 'Valor da unidade produzida é 0 (zero). Nenhuma conta a pagar foi gerada.' };
    }

    const [fornecedorRows] = await dbPublico.query(
        `SELECT CODIGO, RAZAO_SOCIAL, CENTRO_CUSTO, DEPART FROM cad_forn WHERE CODIGO = ? LIMIT 1;`,
        { replacements: [fornecedorId] }
    );
    const fornecedor = fornecedorRows && fornecedorRows[0] ? fornecedorRows[0] : { CENTRO_CUSTO: 0, DEPART: 0 };

    const historico = `GERADO ATRAVÉS DE APONTAMENTO. CÓDIGO DE PRODUÇÃO: ${contexto.PRODUCAO}; CÓDIGO DA OPERAÇÃO: ${contexto.COD_BARRAS}; QUANTIDADE PRODUZIDA: ${produzido}`;

    if (modoGeracao === 'I') {
        // No desktop abre a tela de Contas a Pagar para o usuário completar manualmente;
        // no web devolvemos os dados para a tela de Contas a Pagar pré-preencher o formulário.
        return {
            gerada: false,
            pendenteLancamentoManual: true,
            sugestao: {
                filial: contexto.FILIAL,
                documento: contexto.COD_BARRAS,
                fornecedor_id: helper.verificarCodificarPk(fornecedorId),
                valor: valorTotal,
                historico,
                centro_custo: fornecedor.CENTRO_CUSTO,
                depart: fornecedor.DEPART,
                id_apontamento: idApontamento
            }
        };
    }

    const hoje = new Date();
    const dataISO = hoje.toISOString().slice(0, 10);
    const competencia = `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`;
    const tipoPagamento = await buscarRecPadraoFilial(contexto.FILIAL);

    // Título do apontamento nasce em aberto (VALOR_PAGO 0, DATA_PGTO zerada) — baixas-somente-leitura
    await dbFinanceiro.query(
        `INSERT INTO ct_pagar (
            FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO,
            HISTORICO, CENTRO_CUSTO, SERIE, DEPART, COMPRADOR, VALOR_PAGO,
            DATA_PGTO, PARCIAL, PERC_MULTA, PERC_JUROS,
            DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA,
            ACEITE, TIPO_PAGAMENTO, COMPETENCIA, IMPRESSO,
            PROVISAO, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO, ID_ATIVIDADE,
            ID_APONTAMENTO
        ) VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, 0, ?, 0, 0,
            '0000-00-00', 'N', 0, 0,
            ?, 0, 0, 0, 0,
            '', ?, ?, 'N',
            'N', 0, 0, 0, 0,
            ?
        );`,
        {
            replacements: [
                contexto.FILIAL || 0, contexto.COD_BARRAS, fornecedorId, valorTotal, dataISO,
                historico.toUpperCase(), fornecedor.CENTRO_CUSTO, fornecedor.DEPART,
                dataISO,
                tipoPagamento, competencia,
                idApontamento
            ]
        }
    );

    return { gerada: true, valor: valorTotal };
}

// GET /operacoes_producao/barras/:codBarras - equivalente de Tdm_operacao.PesquisarOperacao
module.exports.buscarPorCodigoBarras = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!codBarras) {
            return res.status(400).json({ success: false, message: 'Código de barras não informado.' });
        }

        const contexto = await buscarContextoOperacao(codBarras, req);
        if (!contexto) {
            return res.status(404).json({ success: false, message: `Operação ${codBarras} não encontrada.` });
        }

        const parametros = await buscarParametros();
        await autoCriarEntradaSeNecessario(codBarras, contexto, parametros);

        let produtoDescricao = null;
        if (contexto.PRODUTO) {
            const [produtoRows] = await dbPublico.query(
                `SELECT DESCRICAO FROM cad_prod WHERE CODIGO = ? LIMIT 1;`,
                { replacements: [contexto.PRODUTO] }
            );
            produtoDescricao = produtoRows && produtoRows[0] ? produtoRows[0].DESCRICAO : null;
        }

        res.json({
            success: true,
            data: {
                id: helper.verificarCodificarPk(contexto.ID_REGISTRO),
                cod_barras: contexto.COD_BARRAS,
                situacao: contexto.SITUACAO,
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
        console.error('[APONTAMENTO CONTROLLER] Erro ao buscar operação por código de barras:', err);
        res.status(500).json({ success: false, message: 'Erro ao buscar operação.', error: err.message });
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

        // Etapas da OP na célula do usuário: primeiro as que ainda não terminaram, na ordem de execução
        const [etapas] = await dbProducao.query(
            `SELECT a.COD_BARRAS, a.SITUACAO
             FROM apontamento a
             JOIN operacao_producao op ON op.ID = a.OPERACAO_PRODUCAO_ID
             WHERE a.PRODUCAO = ? AND op.COD_CELULA_TER = ?
             ORDER BY (a.SITUACAO = 'FINALIZADO'), a.PRIORIDADE, a.ID_REGISTRO;`,
            { replacements: [producao.CODIGO, celula.id] }
        );
        const nomeCelula = celula.nome || `célula ${celula.id}`;
        if (!etapas || !etapas.length) {
            return res.status(404).json({ success: false, message: `A ordem de produção ${producao.CODIGO} não tem etapa na ${nomeCelula} (a célula do seu cadastro).` });
        }
        if (etapas[0].SITUACAO === 'FINALIZADO') {
            return res.status(422).json({ success: false, message: `Todas as etapas da ordem de produção ${producao.CODIGO} na ${nomeCelula} já estão finalizadas.` });
        }

        req.params.codBarras = String(etapas[0].COD_BARRAS || '').trim();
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
        if (!(await operacaoVisivel(req, res, codBarras))) return;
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
        console.error('[APONTAMENTO CONTROLLER] Erro ao listar entradas:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar entradas.', error: err.message });
    }
};

module.exports.criarEntrada = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.10', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.10') });
        }

        const codBarras = String(req.params.codBarras || '').trim();
        const quantidade = parseFloat(req.body.quantidade);
        // COD_FORNECEDOR não aceita NULL na tabela (igual ao desktop, que sempre grava 0 quando não há fornecedor).
        const fornecedorId = req.body.fornecedor_id ? helper.verificarDecodificarPk(req.body.fornecedor_id) : 0;

        if (!codBarras || !quantidade || quantidade <= 0) {
            return res.status(400).json({ success: false, message: 'Quantidade inválida.' });
        }

        const contexto = await buscarContextoOperacao(codBarras, req);
        if (!contexto) {
            return res.status(404).json({ success: false, message: `Operação ${codBarras} não encontrada.` });
        }

        if (contexto.CELULA_TIPO === 'E' && !fornecedorId) {
            return res.status(400).json({ success: false, message: 'O fornecedor deve ser informado. Verifique!' });
        }

        const parametros = await buscarParametros();
        if (parametros.APONTA_MAIS_QUE_OP === 'N') {
            const producaoQtde = parseFloat(contexto.PRODUCAO_QTDE) || 0;
            if (quantidade > producaoQtde) {
                return res.status(400).json({ success: false, message: 'Atenção, esta quantidade é maior que a produção. Verifique!' });
            }

            const [somaRows] = await dbProducao.query(
                `SELECT COALESCE(SUM(QUANTIDADE), 0) AS TOTAL FROM apontamento_entrada WHERE LIG_ID_OPERACAO = ?;`,
                { replacements: [codBarras] }
            );
            const totalAtual = parseFloat(somaRows[0].TOTAL) || 0;
            if ((totalAtual + quantidade) > producaoQtde) {
                return res.status(400).json({ success: false, message: 'Atenção, a quantidade adicionada é maior que a produção. Verifique!' });
            }
        }

        const [idEntrada] = await dbProducao.query(
            `INSERT INTO apontamento_entrada (LIG_ID_OPERACAO, QUANTIDADE, DATA_ENTRADA, HORA_ENTRADA, COD_FORNECEDOR)
             VALUES (?, ?, CURDATE(), CURTIME(), ?);`,
            { replacements: [codBarras, quantidade, fornecedorId] }
        );

        const codBarrasEntrada = montarCodigoBarrasFilho(codBarras, '1', idEntrada);
        await dbProducao.query(
            `UPDATE apontamento_entrada SET COD_BARRAS_ENTRADA = ? WHERE ID_ENTRADA = ?;`,
            { replacements: [codBarrasEntrada, idEntrada] }
        );

        if (contexto.SITUACAO !== 'EM ANDAMENTO') {
            await dbProducao.query(
                `UPDATE apontamento SET SITUACAO = 'EM ANDAMENTO' WHERE COD_BARRAS = ?;`,
                { replacements: [codBarras] }
            );
        }

        res.json({
            success: true,
            message: 'Entrada registrada com sucesso.',
            data: { id: helper.verificarCodificarPk(idEntrada), cod_barras_entrada: codBarrasEntrada }
        });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao criar entrada:', err);
        res.status(500).json({ success: false, message: 'Erro ao registrar entrada.', error: err.message });
    }
};

module.exports.excluirEntrada = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.09', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.09') });
        }

        const id = helper.verificarDecodificarPk(req.params.id);
        if (!(await operacaoVisivel(req, res, await operacaoDoRegistro('apontamento_entrada', 'ID_ENTRADA', id)))) return;
        await dbProducao.query(`DELETE FROM apontamento_entrada WHERE ID_ENTRADA = ?;`, { replacements: [id] });

        res.json({ success: true, message: 'Entrada removida com sucesso.' });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao excluir entrada:', err);
        res.status(500).json({ success: false, message: 'Erro ao excluir entrada.', error: err.message });
    }
};

// ===== Apontamentos de tempo (apontamento_detalhe) =====

module.exports.listarApontamentos = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!(await operacaoVisivel(req, res, codBarras))) return;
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
        console.error('[APONTAMENTO CONTROLLER] Erro ao listar apontamentos:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar apontamentos.', error: err.message });
    }
};

module.exports.iniciarApontamento = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.10', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.10') });
        }

        const codBarras = String(req.params.codBarras || '').trim();
        const contexto = await buscarContextoOperacao(codBarras, req);
        if (!contexto) {
            return res.status(404).json({ success: false, message: `Operação ${codBarras} não encontrada.` });
        }

        const [abertoRows] = await dbProducao.query(
            `SELECT ID_APONTAMENTO FROM apontamento_detalhe WHERE LIG_ID_OPERACAO = ? AND HORA_FIM IS NULL LIMIT 1;`,
            { replacements: [codBarras] }
        );
        if (abertoRows && abertoRows.length > 0) {
            return res.status(400).json({ success: false, message: 'Já existe um apontamento em andamento para esta operação.' });
        }

        let codBarrasEntrada = req.body.cod_barras_entrada || null;
        if (!codBarrasEntrada) {
            const [entradaUnica] = await dbProducao.query(
                `SELECT COD_BARRAS_ENTRADA FROM apontamento_entrada WHERE LIG_ID_OPERACAO = ?;`,
                { replacements: [codBarras] }
            );
            if (entradaUnica && entradaUnica.length === 1) {
                codBarrasEntrada = entradaUnica[0].COD_BARRAS_ENTRADA;
            }
            // O apontamento fica ligado a uma entrada (COD_BARRAS_ENTRADA não aceita vazio): sem ela, explica o que fazer
            if (!codBarrasEntrada) {
                return res.status(422).json({
                    success: false,
                    message: entradaUnica && entradaUnica.length > 1
                        ? 'Esta operação tem mais de uma entrada: escolha a entrada do apontamento (bipe o código de barras da entrada).'
                        : 'Registre a entrada da quantidade nesta operação (aba Entradas) antes de iniciar o apontamento.',
                });
            }
        }

        const [idApontamento] = await dbProducao.query(
            `INSERT INTO apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_CADASTRO, COD_BARRAS_ENTRADA)
             VALUES (?, CURDATE(), CURTIME(), CURDATE(), ?);`,
            { replacements: [codBarras, codBarrasEntrada] }
        );

        await dbProducao.query(
            `UPDATE apontamento SET SITUACAO = 'EM ANDAMENTO' WHERE COD_BARRAS = ?;`,
            { replacements: [codBarras] }
        );

        res.json({
            success: true,
            message: 'Apontamento iniciado com sucesso.',
            data: { id: helper.verificarCodificarPk(idApontamento) }
        });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao iniciar apontamento:', err);
        res.status(500).json({ success: false, message: 'Erro ao iniciar apontamento.', error: err.message });
    }
};

module.exports.finalizarApontamento = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.10', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.10') });
        }

        const idApontamento = helper.verificarDecodificarPk(req.params.id);
        const produzido = parseFloat(req.body.produzido || 0);
        const perdido = parseFloat(req.body.perdido || 0);
        // COD_FORNECEDOR não aceita NULL na tabela (igual ao desktop, que sempre grava 0 quando não há fornecedor).
        const fornecedorId = req.body.fornecedor_id ? helper.verificarDecodificarPk(req.body.fornecedor_id) : 0;
        const codBarrasEntradaInformado = req.body.cod_barras_entrada || null;

        if (produzido <= 0 && perdido <= 0) {
            return res.status(400).json({ success: false, message: 'Atenção, você não informou nenhuma quantidade. Verifique!' });
        }

        const [apRows] = await dbProducao.query(
            `SELECT ID_APONTAMENTO, LIG_ID_OPERACAO, DATA_FIM, HORA_FIM FROM apontamento_detalhe WHERE ID_APONTAMENTO = ? LIMIT 1;`,
            { replacements: [idApontamento] }
        );
        if (!apRows || apRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Apontamento não encontrado.' });
        }
        const apontamentoAtual = apRows[0];
        if (apontamentoAtual.DATA_FIM && apontamentoAtual.HORA_FIM) {
            return res.status(400).json({ success: false, message: 'Este apontamento já foi finalizado.' });
        }

        const codBarras = apontamentoAtual.LIG_ID_OPERACAO;
        const contexto = await buscarContextoOperacao(codBarras, req);
        if (!contexto) {
            return res.status(404).json({ success: false, message: `Operação ${codBarras} não encontrada.` });
        }

        if (contexto.CELULA_TIPO === 'E' && !fornecedorId) {
            return res.status(400).json({ success: false, message: 'O fornecedor deve ser informado. Verifique!' });
        }

        const parametros = await buscarParametros();
        if (parametros.APONTA_MAIS_QUE_OP === 'N' && produzido > 0) {
            if (produzido > (parseFloat(contexto.PRODUCAO_QTDE) || 0)) {
                return res.status(400).json({ success: false, message: 'Atenção, esta quantidade é maior que a produção. Verifique!' });
            }

            const [[somaProduzido]] = await dbProducao.query(
                `SELECT COALESCE(SUM(PRODUZIDO), 0) AS TOTAL FROM apontamento_detalhe WHERE LIG_ID_OPERACAO = ?;`,
                { replacements: [codBarras] }
            );
            const [[somaEntrada]] = await dbProducao.query(
                `SELECT COALESCE(SUM(QUANTIDADE), 0) AS TOTAL FROM apontamento_entrada WHERE LIG_ID_OPERACAO = ?;`,
                { replacements: [codBarras] }
            );
            const totalApontado = parseFloat(somaProduzido.TOTAL) || 0;
            const totalEntrada = parseFloat(somaEntrada.TOTAL) || 0;
            if ((totalApontado + produzido) > totalEntrada) {
                return res.status(400).json({ success: false, message: 'Atenção, a quantidade apontada é maior que a produção. Verifique!' });
            }
        }

        const codBarrasApontamento = montarCodigoBarrasFilho(codBarras, '2', idApontamento);

        await dbProducao.query(
            `UPDATE apontamento_detalhe
             SET DATA_FIM = CURDATE(), HORA_FIM = CURTIME(), PRODUZIDO = ?, PERDIDO = ?, COD_FORNECEDOR = ?,
                 COD_BARRAS_APONTAMENTO = ?, COD_BARRAS_ENTRADA = COALESCE(?, COD_BARRAS_ENTRADA)
             WHERE ID_APONTAMENTO = ?;`,
            { replacements: [produzido, perdido, fornecedorId, codBarrasApontamento, codBarrasEntradaInformado, idApontamento] }
        );

        let contaPagarInfo = { gerada: false };
        if (contexto.CELULA_TIPO === 'E' && fornecedorId && produzido > 0) {
            contaPagarInfo = await gerarContaPagarApontamento({ idApontamento, contexto, fornecedorId, produzido, parametros });
        }

        // A transição final de situação da operação (permanecer "EM ANDAMENTO" para novo apontamento,
        // ou encerrar como "FINALIZADO") é decidida pela tela - equivalente ao botão "Gravar" do
        // SAX desktop, que só finaliza a operação quando o operador confirma explicitamente.
        let opEncerrada = null;
        if (req.body.finalizar_operacao === true) {
            await dbProducao.query(
                `UPDATE apontamento SET SITUACAO = 'FINALIZADO', DATA_TERMINO = CURDATE(), HORA_TERMINO = CURTIME() WHERE COD_BARRAS = ?;`,
                { replacements: [codBarras] }
            );

            await aplicarEncerramentoAutomatico(contexto.ID_REGISTRO, contexto.SITUACAO, parametros);
            opEncerrada = await finalizarOpSeUltimaEtapa(contexto.PRODUCAO, parametros, req);
        }

        res.json({
            success: true,
            message: 'Apontamento finalizado com sucesso.',
            op_encerrada: opEncerrada,
            data: { id: helper.verificarCodificarPk(idApontamento), cod_barras_apontamento: codBarrasApontamento },
            conta_pagar: contaPagarInfo
        });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao finalizar apontamento:', err);
        res.status(500).json({ success: false, message: 'Erro ao finalizar apontamento.', error: err.message });
    }
};

module.exports.excluirApontamento = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.09', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.09') });
        }

        const id = helper.verificarDecodificarPk(req.params.id);
        if (!(await operacaoVisivel(req, res, await operacaoDoRegistro('apontamento_detalhe', 'ID_APONTAMENTO', id)))) return;

        const [contaRows] = await dbFinanceiro.query(
            `SELECT CODIGO, DATA_PGTO FROM ct_pagar WHERE ID_APONTAMENTO = ?;`,
            { replacements: [id] }
        );

        if (contaRows && contaRows.length > 0) {
            const contaPaga = contaRows.some(c => c.DATA_PGTO && c.DATA_PGTO !== '0000-00-00');
            if (contaPaga) {
                return res.status(409).json({
                    success: false,
                    message: 'Já existe uma conta paga para o fornecedor sobre este apontamento. Faça o estorno para excluí-lo!'
                });
            }

            if (req.body.confirmarExclusaoContaPagar !== true) {
                return res.status(409).json({
                    success: false,
                    requerConfirmacao: true,
                    message: 'Este apontamento já gerou uma conta a pagar para o fornecedor. Confirme a exclusão para remover o apontamento e a conta.'
                });
            }

            await dbFinanceiro.query(`DELETE FROM ct_pagar WHERE ID_APONTAMENTO = ?;`, { replacements: [id] });
        }

        await dbProducao.query(`DELETE FROM apontamento_detalhe WHERE ID_APONTAMENTO = ?;`, { replacements: [id] });

        res.json({ success: true, message: 'Apontamento removido com sucesso.' });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao excluir apontamento:', err);
        res.status(500).json({ success: false, message: 'Erro ao excluir apontamento.', error: err.message });
    }
};

// ===== Paradas (apontamento_parada) =====

module.exports.listarParadas = async function (req, res) {
    try {
        const codBarras = String(req.params.codBarras || '').trim();
        if (!(await operacaoVisivel(req, res, codBarras))) return;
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
        console.error('[APONTAMENTO CONTROLLER] Erro ao listar paradas:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar paradas.', error: err.message });
    }
};

module.exports.criarParada = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.10', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.10') });
        }

        const codBarras = String(req.params.codBarras || '').trim();
        const motivoId = req.body.motivo_id ? helper.verificarDecodificarPk(req.body.motivo_id) : null;

        if (!motivoId) {
            return res.status(400).json({ success: false, message: 'Atenção, você não selecionou um motivo. Verifique!' });
        }

        const contexto = await buscarContextoOperacao(codBarras, req);
        if (!contexto) {
            return res.status(404).json({ success: false, message: `Operação ${codBarras} não encontrada.` });
        }

        const [idParada] = await dbProducao.query(
            `INSERT INTO apontamento_parada (LIG_ID_OPERACAO, LIG_ID_STATUS, DATA_INICIO, HORA_INICIO, DATA_CADASTRO)
             VALUES (?, ?, CURDATE(), CURTIME(), CURDATE());`,
            { replacements: [codBarras, motivoId] }
        );

        await dbProducao.query(
            `UPDATE apontamento SET SITUACAO = 'PAUSADA' WHERE COD_BARRAS = ?;`,
            { replacements: [codBarras] }
        );

        res.json({
            success: true,
            message: 'Parada registrada com sucesso.',
            data: { id: helper.verificarCodificarPk(idParada) }
        });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao criar parada:', err);
        res.status(500).json({ success: false, message: 'Erro ao registrar parada.', error: err.message });
    }
};

module.exports.finalizarParada = async function (req, res) {
    try {
        const permitido = await helper.verificarPermissao('400.10', req.userId);
        if (!permitido) {
            return res.status(403).json({ success: false, message: permissaoPpcp.mensagem('400.10') });
        }

        const id = helper.verificarDecodificarPk(req.params.id);
        if (!(await operacaoVisivel(req, res, await operacaoDoRegistro('apontamento_parada', 'ID_PARADA', id)))) return;

        const [paradaRows] = await dbProducao.query(
            `SELECT ID_PARADA, LIG_ID_OPERACAO, HORA_FIM FROM apontamento_parada WHERE ID_PARADA = ? LIMIT 1;`,
            { replacements: [id] }
        );
        if (!paradaRows || paradaRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Parada não encontrada.' });
        }
        if (paradaRows[0].HORA_FIM) {
            return res.status(400).json({ success: false, message: 'Esta parada já foi finalizada.' });
        }

        await dbProducao.query(`UPDATE apontamento_parada SET HORA_FIM = CURTIME() WHERE ID_PARADA = ?;`, { replacements: [id] });
        await dbProducao.query(
            `UPDATE apontamento SET SITUACAO = 'EM ANDAMENTO' WHERE COD_BARRAS = ?;`,
            { replacements: [paradaRows[0].LIG_ID_OPERACAO] }
        );

        res.json({ success: true, message: 'Parada finalizada com sucesso.' });
    } catch (err) {
        console.error('[APONTAMENTO CONTROLLER] Erro ao finalizar parada:', err);
        res.status(500).json({ success: false, message: 'Erro ao finalizar parada.', error: err.message });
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
