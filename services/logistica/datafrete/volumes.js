const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const configuracao = require('./configuracao');

/*
 * Datafrete — cotação de frete por volumes do pedido (uFrmCotacaoVolumes.pas do desktop): tabelas do desktop
 * ${DB_PREFIX}_principal.cotacao_frete_pedido (uma por pedido; vale a primeira, como a conferência do SAX Separação) e
 * item_cotacao_frete_pedido (os volumes: peso em kg e medidas na unidade da integração).
 *
 *   await volumes.ler(pedido)                        → { id, volumes, cotacao } (cotacao null sem valor nem seleção)
 *   await volumes.gravar(t, pedido, { volumes, cotacao })   grava (cotacao undefined mantém a atual)
 *   await volumes.depoisDeGravar(req, r, { anterior, atual })   status, históricos e avisos (fora da transação)
 *   await volumes.avisarAguardando(pedido)           sino do vendedor: pedido com volumes aguardando a cotação
 *
 * Cotação: { tipo: 'INTEGRACAO', id_cotacao, opcao, requisicao_json, resposta_json } (a opção escolhida entre as da
 * Datafrete) ou { tipo: 'MANUAL', transportadora, valor, numero, observacao } (frete negociado à mão: transportadora e
 * valor obrigatórios, como o desktop).
 */

const P = () => bancoEmpresa.prefixo();
const sel = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const arred2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const MAX_VOLUMES = 200;

const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const moedaBr = (v) => arred2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function dataIso(v) {
    if (!v) return null;
    const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
    return t > '1900-01-01' ? t : null;
}

function lerJson(v) {
    try { const o = JSON.parse(texto(v)); return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
}

/** Volumes do corpo → lista limpa e a lista de problemas (peso e medidas maiores que zero). */
function validarVolumes(lista) {
    const problemas = [];
    if (!Array.isArray(lista)) return { volumes: [], problemas: ['Informe a lista de volumes.'] };
    if (lista.length > MAX_VOLUMES) problemas.push(`No máximo ${MAX_VOLUMES} volumes por pedido.`);
    const volumes = lista.slice(0, MAX_VOLUMES).map((v, i) => {
        const item = {
            item: i + 1,
            peso: arred2(v && v.peso), largura: arred2(v && v.largura), altura: arred2(v && v.altura), comprimento: arred2(v && v.comprimento),
            caixa_padrao_id: Number(v && v.caixa_padrao_id) > 0 ? Number(v.caixa_padrao_id) : null,
        };
        const faltam = ['peso', 'largura', 'altura', 'comprimento'].filter((c) => !(item[c] > 0));
        if (faltam.length) problemas.push(`Volume ${i + 1}: ${faltam.map((c) => ({ peso: 'peso', largura: 'largura', altura: 'altura', comprimento: 'comprimento' }[c])).join(', ')} deve(m) ser maior(es) que zero`);
        if (['peso', 'largura', 'altura', 'comprimento'].some((c) => item[c] > 99999999)) problemas.push(`Volume ${i + 1}: valor grande demais`);
        return item;
    });
    return { volumes, problemas };
}

/** Linha da cotação do pedido (a primeira) com a transportadora. */
async function linha(pedido, transaction) {
    const [c] = await sel(`
        SELECT c.ID id, c.DATA data, c.VALOR valor, c.COTACAO_SELECIONADA_ID selecionada, c.DATA_PREVISAO_ENTREGA previsao, c.TRANSPORTADORA_ID transportadora,
               c.COTACAO_MANUAL manual, c.NUMERO_COTACAO_MANUAL numero_manual, c.OBSERVACAO_MANUAL observacao_manual,
               TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) transportadora_nome
          FROM ${P()}_principal.cotacao_frete_pedido c
          LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.TRANSPORTADORA_ID
         WHERE c.PEDIDO_ID = :pedido ORDER BY c.ID LIMIT 1 ${transaction ? 'FOR UPDATE' : ''}`, { pedido: Number(pedido) }, transaction);
    return c || null;
}

function paraCotacao(c) {
    if (!c) return null;
    const valor = arred2(c.valor);
    const selecionada = lerJson(c.selecionada);
    const manual = c.manual === 'S';
    if (!(valor > 0) && !selecionada && !manual) return null;
    return {
        tipo: manual ? 'MANUAL' : 'INTEGRACAO',
        data: c.data ? String(c.data instanceof Date ? c.data.toISOString() : c.data).replace('T', ' ').slice(0, 19) : null,
        valor,
        previsao: dataIso(c.previsao),
        transportadora: Number(c.transportadora) > 0 ? { codigo: Number(c.transportadora), nome: texto(c.transportadora_nome) } : null,
        numero: manual ? texto(c.numero_manual) : '',
        observacao: manual ? texto(c.observacao_manual) : '',
        // Opção escolhida (JSON da Datafrete, como o desktop grava): transportador, prazo e descrição para a tela
        opcao: selecionada ? {
            cod_tabela: selecionada.cod_tabela ?? null, transportador: texto(selecionada.nome_transportador || selecionada.transportador),
            descricao: texto(selecionada.descricao), prazo: Number(selecionada.prazo_entrega ?? selecionada.prazo) || null,
            id_cotacao: texto(selecionada.id_cotacao),
        } : null,
    };
}

async function ler(pedido, transaction) {
    const c = await linha(pedido, transaction);
    if (!c) return { id: null, volumes: [], cotacao: null };
    const itens = await sel(`SELECT i.ITEM item, i.PESO peso, i.LARGURA largura, i.ALTURA altura, i.COMPRIMENTO comprimento, i.CAIXA_PADRAO_ID caixa_padrao_id
        FROM ${P()}_principal.item_cotacao_frete_pedido i WHERE i.COTACAO_FRETE_PEDIDO_ID = :id ORDER BY i.ITEM, i.ID`, { id: c.id }, transaction);
    return {
        id: Number(c.id),
        volumes: itens.map((i, k) => ({
            item: k + 1, peso: arred2(i.peso), largura: arred2(i.largura), altura: arred2(i.altura), comprimento: arred2(i.comprimento),
            caixa_padrao_id: Number(i.caixa_padrao_id) > 0 ? Number(i.caixa_padrao_id) : null,
        })),
        cotacao: paraCotacao(c),
    };
}

/** Unidade das medidas (da configuração da empresa do pedido, senão da única ligada): 'cm' ou 'm'. */
async function unidade(filial) {
    const ativas = await configuracao.ativas();
    const conf = ativas.find((c) => c.empresaId === Number(filial)) || ativas[0] || null;
    return { ativa: ativas.length > 0, unidade: conf && conf.unidade === 'METRO' ? 'm' : 'cm' };
}

/** Campos da cotação a gravar a partir do corpo. Devolve { campos } ou { problemas }. */
async function camposDaCotacao(cotacao, transaction) {
    if (cotacao.tipo === 'MANUAL') {
        const problemas = [];
        const transportadora = Number(cotacao.transportadora) || 0;
        const valor = arred2(cotacao.valor);
        if (!(transportadora > 0)) problemas.push('Escolha a transportadora da cotação manual');
        if (!(valor > 0)) problemas.push('Informe o valor da cotação manual (maior que zero)');
        if (transportadora > 0) {
            const [f] = await sel(`SELECT CODIGO FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, { c: transportadora }, transaction);
            if (!f) problemas.push(`Transportadora ${transportadora} não encontrada`);
        }
        if (texto(cotacao.numero).length > 50) problemas.push('O número da cotação manual deve ter até 50 caracteres');
        if (texto(cotacao.observacao).length > 200) problemas.push('A observação da cotação manual deve ter até 200 caracteres');
        if (problemas.length) return { problemas };
        return {
            campos: {
                REQUISICAO_JSON: '', RESPOSTA_JSON: '', VALOR: valor, COTACAO_SELECIONADA_ID: '', TRANSPORTADORA_ID: transportadora,
                DATA_PREVISAO_ENTREGA: dataIso(cotacao.previsao), COTACAO_MANUAL: 'S',
                NUMERO_COTACAO_MANUAL: paraLatin1(texto(cotacao.numero)).slice(0, 50), OBSERVACAO_MANUAL: paraLatin1(texto(cotacao.observacao)).slice(0, 200),
            },
            idCotacao: '',
        };
    }
    if (cotacao.tipo === 'INTEGRACAO') {
        const o = cotacao.opcao || {};
        const valor = arred2(o.valor);
        if (!(valor > 0)) return { problemas: ['Escolha uma opção de frete da Datafrete'] };
        const idCotacao = texto(cotacao.id_cotacao).slice(0, 50);
        // Mesmo conteúdo que o desktop grava em COTACAO_SELECIONADA_ID: o item escolhido da resposta (com o id da cotação)
        let escolhida = lerJson(typeof o.json === 'string' ? o.json : JSON.stringify(o.json || null)) || {};
        escolhida = { ...escolhida, id_cotacao: idCotacao, cod_tabela: escolhida.cod_tabela ?? o.cod_tabela ?? null, nome_transportador: escolhida.nome_transportador || o.transportador || '' };
        const transportadora = Number(o.transportadora && o.transportadora.codigo) || 0;
        return {
            campos: {
                REQUISICAO_JSON: texto(cotacao.requisicao_json).slice(0, 60000), RESPOSTA_JSON: texto(cotacao.resposta_json).slice(0, 60000),
                VALOR: valor, COTACAO_SELECIONADA_ID: JSON.stringify(escolhida), TRANSPORTADORA_ID: transportadora,
                DATA_PREVISAO_ENTREGA: dataIso(o.previsao), COTACAO_MANUAL: 'N', NUMERO_COTACAO_MANUAL: '', OBSERVACAO_MANUAL: '',
            },
            idCotacao,
        };
    }
    return { problemas: ['Tipo de cotação inválido (INTEGRACAO ou MANUAL)'] };
}

/**
 * Grava volumes e (opcional) a cotação, na transação. Devolve { id, idCotacao } (idCotacao: o da Datafrete quando a
 * cotação foi gravada agora; '' na manual; undefined sem cotação nova).
 */
async function gravar(t, pedido, { volumes, campos, idCotacao }) {
    const atual = await linha(pedido, t);
    let id = atual ? Number(atual.id) : 0;
    if (!id) {
        const [novo] = await exec(`INSERT INTO ${P()}_principal.cotacao_frete_pedido (PEDIDO_ID, API, REQUISICAO_JSON, RESPOSTA_JSON, DATA, VALOR, COTACAO_SELECIONADA_ID,
            DATA_PREVISAO_ENTREGA, TRANSPORTADORA_ID, COTACAO_MANUAL, NUMERO_COTACAO_MANUAL, OBSERVACAO_MANUAL)
            VALUES (:p, 'DATAFRETE', '', '', NULL, 0, '', NULL, 0, 'N', '', '')`, { p: Number(pedido) }, t);
        id = Number(novo);
    }
    if (campos) {
        await exec(`UPDATE ${P()}_principal.cotacao_frete_pedido SET REQUISICAO_JSON = :REQUISICAO_JSON, RESPOSTA_JSON = :RESPOSTA_JSON, DATA = NOW(), VALOR = :VALOR,
            COTACAO_SELECIONADA_ID = :COTACAO_SELECIONADA_ID, DATA_PREVISAO_ENTREGA = :DATA_PREVISAO_ENTREGA, TRANSPORTADORA_ID = :TRANSPORTADORA_ID,
            COTACAO_MANUAL = :COTACAO_MANUAL, NUMERO_COTACAO_MANUAL = :NUMERO_COTACAO_MANUAL, OBSERVACAO_MANUAL = :OBSERVACAO_MANUAL WHERE ID = :id`, { ...campos, id }, t);
    }
    if (volumes) {
        await exec(`DELETE FROM ${P()}_principal.item_cotacao_frete_pedido WHERE COTACAO_FRETE_PEDIDO_ID = :id`, { id }, t);
        for (const v of volumes) {
            await exec(`INSERT INTO ${P()}_principal.item_cotacao_frete_pedido (COTACAO_FRETE_PEDIDO_ID, ITEM, PESO, LARGURA, ALTURA, COMPRIMENTO, CAIXA_PADRAO_ID)
                VALUES (:id, :item, :peso, :l, :a, :c, :caixa)`, { id, item: v.item, peso: v.peso, l: v.largura, a: v.altura, c: v.comprimento, caixa: v.caixa_padrao_id }, t);
        }
    }
    return { id, idCotacao };
}

/** Linha do histórico do pedido (hist_orc), como THistoricoOrcamento.salvar do desktop. */
async function historico(t, pedido, usuario, observacao) {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    await exec(`INSERT INTO ${P()}_principal.hist_orc (ORCAMENTO, USUARIO, DATA_ORCAMENTO, HORA_ORCAMENTO, OBSERVACAO) VALUES (:p, :u, :d, :h, :o)`, {
        p: Number(pedido), u: Number(usuario) || 0, d: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
        h: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`, o: paraLatin1(observacao).slice(0, 600),
    }, t);
}

/** Status "frete cotado" da empresa (Empresas > Parâmetros da empresa, STATUS_PEDIDO_FRETE_COTADO_ID), 0 sem. */
async function statusFreteCotado(filial, t) {
    const [e] = await sel(`SELECT STATUS_PEDIDO_FRETE_COTADO_ID s FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: Number(filial) || 0 }, t).catch(() => []);
    return Number(e && e.s) || 0;
}

/** Usuários que recebem o aviso "liberado para faturamento" (Colaboradores > "Avisar cotação de frete para faturamento"). */
async function usuariosAvisoFaturamento() {
    try {
        const l = await sel(`SELECT CODIGO c FROM ${P()}_publico.cad_vend WHERE AVISAR_COTACAO_FATURAMENTO = 'S' AND IFNULL(ATIVO, 'S') = 'S' AND IFNULL(BLOQUEADO, 'N') <> 'S'`);
        return l.map((x) => Number(x.c));
    } catch (e) {
        return []; // base sem a coluna (desktop antigo)
    }
}

/** Link da tela do registro no SAX Web para as notificações. */
function linkRegistro(r) {
    return `sales/details_view/${Number(r.codigo)}`;
}

/** Sino dos usuários do aviso de faturamento: "O pedido N já teve a cotação efetuada e está liberado para faturamento". */
async function avisarLiberado(r, valor) {
    const usuarios = await usuariosAvisoFaturamento();
    if (!usuarios.length) return 0;
    const notificacao = require('../../../utils/notificacao');
    let n = 0;
    for (const u of usuarios) {
        await notificacao.criar(u, {
            tipo: 'COTACAO_FRETE', titulo: `Pedido ${r.codigo}: frete cotado`, link: linkRegistro(r), registroTabela: 'cad_orca', registroId: Number(r.codigo),
            mensagem: `O pedido ${r.codigo} já teve sua cotação de frete efetuada (R$ ${moedaBr(valor)}) e está liberado para faturamento.`,
        }).then(() => { n += 1; }).catch((e) => console.error(`[datafrete] aviso de cotação ao usuário ${u}:`, e.message));
    }
    return n;
}

/**
 * Depois de gravar uma cotação com valor (como o desktop, ao gravar com valor): troca o status para o "frete cotado" da
 * empresa (com o histórico "STATUS DO PEDIDO ATUALIZADO PARA N AO COTAR FRETE" e o log de status), histórico do valor
 * quando ele mudou e o aviso no sino. Na transação recebida, menos o aviso (devolvido para enviar depois do commit).
 */
async function efeitosDaCotacao(t, req, r, { valorAnterior, valor, apelido }) {
    const efeitos = { status: null, avisar: false };
    if (!(valor > 0)) return efeitos;
    const usuario = Number(req.userId) || 0;
    const status = await statusFreteCotado(r.filial, t);
    if (status > 0 && Number(r.status) !== status) {
        const troca = await require('../../vendas/status_pedido').trocar(t, {
            codigo: r.codigo, para: status, apelido, computador: req.computadorAuditoria || 'SAX Web', origem: 'ao cotar o frete (cotação de volumes)',
        });
        if (troca.mudou) {
            await historico(t, r.codigo, usuario, `STATUS DO PEDIDO ATUALIZADO PARA ${status} AO COTAR FRETE`);
            efeitos.status = { codigo: status, descricao: troca.descricao, anterior: troca.descricao_anterior };
        }
    }
    if (arred2(valorAnterior) !== arred2(valor)) await historico(t, r.codigo, usuario, `INFORMADO VALOR DE COTAÇÃO ${moedaBr(valor)}`);
    efeitos.avisar = true;
    return efeitos;
}

/**
 * Sino do vendedor do pedido quando ele tem volumes e ainda não tem a cotação (no desktop, aviso a cada 5 minutos na
 * tela inicial, u_login TimerCotacaoFrete). Só com a integração ligada em alguma empresa. Uma notificação por pedido
 * enquanto a anterior não foi lida.
 */
async function avisarAguardando(pedido) {
    try {
        if (!(await configuracao.ativas()).length) return false;
        const [r] = await sel(`SELECT c.CODIGO codigo, c.VENDEDOR vendedor, c.SITUACAO situacao FROM ${P()}_principal.cad_orca c WHERE c.CODIGO = :p`, { p: Number(pedido) });
        if (!r || !(Number(r.vendedor) > 0) || !['EA', 'AI'].includes(texto(r.situacao))) return false;
        const { volumes, cotacao } = await ler(pedido);
        if (!volumes.length || (cotacao && cotacao.valor > 0)) return false;
        const notificacao = require('../../../utils/notificacao');
        await notificacao.garantirEstrutura();
        const [ja] = await sel(`SELECT 1 x FROM ${P()}_xlog.avisoslog WHERE USUARIO_ID = :u AND TIPO = 'COTACAO_FRETE' AND REGISTRO_TABELA = 'cad_orca'
            AND REGISTRO_ID = :p AND IFNULL(VISUALIZADO_USUARIO, 'N') <> 'S' LIMIT 1`, { u: Number(r.vendedor), p: String(r.codigo) }).catch(() => []);
        if (ja) return false;
        await notificacao.criar(Number(r.vendedor), {
            tipo: 'COTACAO_FRETE', titulo: `Pedido ${r.codigo} aguardando a cotação de frete`, link: linkRegistro(r), registroTabela: 'cad_orca', registroId: Number(r.codigo),
            mensagem: `O pedido ${r.codigo} tem ${volumes.length} volume(s) informado(s) e está aguardando a cotação de frete. Abra o pedido e use "Cotação de frete (volumes)" no menu Mais ações.`,
        });
        return true;
    } catch (erro) {
        console.error(`[datafrete] aviso de pedido ${pedido} aguardando cotação:`, erro.message);
        return false;
    }
}

module.exports = {
    MAX_VOLUMES, validarVolumes, ler, unidade, camposDaCotacao, gravar, historico, efeitosDaCotacao, avisarLiberado, avisarAguardando, paraCotacao, linkRegistro,
};
