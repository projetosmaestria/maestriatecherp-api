const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const conciliadora = require('../../services/financeiro/conciliadora/cliente_http');
const localizacao = require('../../services/financeiro/conciliadora/localizacao');
const vinculoManual = require('../../services/financeiro/conciliadora/vinculo_manual');
const auditoria = require('../../utils/auditoria');

/*
 * Financeiro > Movimentação > Conciliação de cartões (Conciliadora) — fase 2: prévia, somente leitura.
 *
 *   GET /conciliacao_cartao/empresas                        empresas com a integração ativa (que o usuário vê)
 *   GET /conciliacao_cartao/previa?empresa=&data_inicial=&data_final=[&atualizar=1]
 *       consulta os pagamentos na Conciliadora (data de pagamento no período) e localiza cada um nos lançamentos
 *       de cartão (regras do desktop em services/financeiro/conciliadora/localizacao.js). Nada é gravado: o
 *       desktop guarda um cache em dados_conciliadora, a web guarda o resultado só na memória por 10 minutos.
 *
 *   GET    /conciliacao_cartao/candidatos?empresa=&id=&texto=&escopo=empresa|todas   lançamentos para o vínculo manual
 *   POST   /conciliacao_cartao/vinculo { empresa, id, movimento_cartao_id }            vincula (ou troca) o lançamento
 *   DELETE /conciliacao_cartao/vinculo?empresa=&id=                                     remove o vínculo manual
 *       (fase 3) o pagamento vem da prévia guardada; a resposta traz o item localizado de novo e o resumo.
 *
 * Mesma permissão da tela do desktop (Integrações SAX > Conciliar Dados XKEY Conciliação).
 */

// Parâmetros > Colaboradores > Permissões de Acesso > Aba Venda e Faturamento > Configurações > 433 - Integrações SAX
const PERMISSAO_CONSULTAR = '433.87';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';

const P = () => process.env.DB_PREFIX;
const FIN = () => `${P()}_financeiro`;
const DIAS_MAXIMO = 31;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAXIMO = 20;
const cache = new Map();

const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

function semPermissao(res) {
    return res.status(403).json({
        message: `Você não tem permissão para consultar a conciliação de cartões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Conciliar Dados XKEY Conciliação (${PERMISSAO_CONSULTAR})</small>`,
    });
}

/** Empresas com a integração ativa; quem não é supervisor vê só as filiais liberadas para ele. */
async function empresasDoUsuario(req) {
    const restringir = !helper.ehSupervisor(req.supervisor) && !req.restrito;
    return consultar(`
        SELECT e.FILIAL AS codigo, e.NOME_FANTASIA AS nome_fantasia, e.RAZAO_SOCIAL AS razao_social
          FROM ${P()}_principal.empresas e
         WHERE EXISTS (SELECT 1 FROM ${P()}_principal.integracao_conciliadora i WHERE i.EMPRESA_ID = e.FILIAL AND i.ATIVO = 'S')
           ${restringir ? `AND e.FILIAL IN (SELECT uf.LIG_ID_FILIAL FROM ${P()}_principal.usuario_filial uf WHERE uf.LIG_ID_USUARIO = :usuario)` : ''}
         ORDER BY e.FILIAL
    `, { usuario: Number(req.userId) || 0 });
}

module.exports.empresas = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const lista = await empresasDoUsuario(req);
        res.json({ data: lista.map((e) => ({ codigo: e.codigo, nome: texto(e.nome_fantasia) || texto(e.razao_social) })) });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.empresas:', erro);
        res.status(500).json({ message: 'Erro ao listar as empresas com a integração ativa.' });
    }
};

const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(`${v}T00:00:00Z`));

/** Contas movimento da prévia com o que falta para a baixa (mesma validação do desktop antes de conciliar). */
async function configuracaoDasContas(ids) {
    if (!ids.length) return {};
    const [colunas] = await consultar(`
        SELECT COUNT(*) AS n FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'PLANO_ANTECIPA_CONCILIADORA_ID'
    `, { banco: FIN() });
    if (!Number(colunas.n)) return Object.fromEntries(ids.map((id) => [id, { sem_colunas: true }]));
    const linhas = await consultar(`
        SELECT CODIGO AS id, IFNULL(FORNECEDOR_CONCILIADORA_ID, 0) AS fornecedor, IFNULL(PLANO_FINANCEIR_CONCILIADORA_ID, 0) AS plano,
               IFNULL(TIPO_PAGAMENTO_CONCILIADORA_ID, 0) AS tipo_pagamento, IFNULL(PLANO_ANTECIPA_CONCILIADORA_ID, 0) AS plano_antecipacao
          FROM ${FIN()}.ct_mvto WHERE CODIGO IN (:ids)
    `, { ids });
    return Object.fromEntries(linhas.map((l) => [l.id, {
        taxa_configurada: l.fornecedor > 0 && l.plano > 0 && l.tipo_pagamento > 0,
        antecipacao_configurada: l.fornecedor > 0 && l.tipo_pagamento > 0 && l.plano_antecipacao > 0,
    }]));
}

async function montarPrevia(empresaId, inicio, fim) {
    const conf = await conciliadora.configuracao(empresaId);
    if (!conf || !conf.ativo) return { erro: 409, message: 'A integração com a Conciliadora não está ativa para esta empresa.' };
    if (!conf.token || !/^\d+$/.test(conf.refoId)) {
        return { erro: 409, message: 'A integração com a Conciliadora desta empresa está sem o token ou o ID da empresa (RefoId).' };
    }

    // Como o desktop: com ID e estabelecimento PIX, a 1ª consulta ignora os PIX e a 2ª traz só os PIX
    const comPix = !!(conf.refoIdPix && conf.estabelecimentoPix);
    let brutos = await conciliadora.todosPagamentos(conf, { inicio, fim });
    if (comPix) {
        brutos = brutos.filter((p) => texto(p.Modalidade).toUpperCase() !== 'PIX');
        const pix = await conciliadora.todosPagamentos(conf, { inicio, fim, pix: true });
        brutos.push(...pix.filter((p) => texto(p.Modalidade).toUpperCase() === 'PIX'));
    }

    const itens = await localizacao.localizar(empresaId, brutos.map(localizacao.normalizar), { margem: conf.margem });
    await completar(itens);
    return {
        empresa: Number(empresaId), data_inicial: inicio, data_final: fim, margem: conf.margem, com_pix: comPix,
        consultado_em: new Date().toISOString(), resumo: resumir(itens), itens,
    };
}

/** Grupo da tela e pendências que impedirão a baixa (fase 4), só dos prontos para conciliar. */
async function completar(itens) {
    const contas = await configuracaoDasContas([...new Set(itens.filter((i) => i.lancamento).map((i) => i.lancamento.conta_id))]);
    for (const i of itens) {
        delete i.pendencias;
        if (i.situacao === 'LOCALIZADO' && !i.ja_baixado) {
            const c = contas[i.lancamento.conta_id] || {};
            const pend = [];
            if (!i.lancamento.plano_financeiro_id) pend.push('sem_plano_titulo');
            if (c.sem_colunas) pend.push('base_sem_campos');
            else {
                if (i.valor_taxa > 0 && !c.taxa_configurada) pend.push('conta_sem_taxa');
                if (i.valor_antecipacao > 0 && !c.antecipacao_configurada) pend.push('conta_sem_antecipacao');
            }
            if (pend.length) i.pendencias = pend;
        }
        if (i.situacao === 'LOCALIZADO') i.grupo = i.ja_baixado ? 'baixados' : 'prontos';
        else i.grupo = i.motivo === 'sem_lancamento' ? 'nao_localizados' : 'atencao';
    }
}

function resumir(itens) {
    const soma = (lista, campo) => Math.round(lista.reduce((t, i) => t + (Number(i[campo]) || 0), 0) * 100) / 100;
    const resumoDe = (lista) => ({
        quantidade: lista.length,
        valor_bruto: soma(lista, 'valor_bruto'), valor_taxa: soma(lista, 'valor_taxa'), outras_despesas: soma(lista, 'outras_despesas'),
        valor_liquido: soma(lista, 'valor_liquido'), valor_antecipacao: soma(lista, 'valor_antecipacao'),
    });
    const resumo = { total: resumoDe(itens) };
    for (const g of ['prontos', 'atencao', 'nao_localizados', 'baixados']) resumo[g] = resumoDe(itens.filter((i) => i.grupo === g));
    resumo.prontos.com_pendencia = itens.filter((i) => i.grupo === 'prontos' && i.pendencias).length;
    return resumo;
}

module.exports.previa = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const empresa = Number(req.query.empresa) || 0;
        const inicio = texto(req.query.data_inicial);
        const fim = texto(req.query.data_final) || inicio;
        const problemas = [];
        if (!empresa) problemas.push('Escolha a empresa.');
        if (!dataValida(inicio) || !dataValida(fim)) problemas.push('Informe as datas de pagamento (inicial e final).');
        else if (fim < inicio) problemas.push('A data final é anterior à inicial.');
        else if ((new Date(fim) - new Date(inicio)) / 86400000 + 1 > DIAS_MAXIMO) problemas.push(`Consulte no máximo ${DIAS_MAXIMO} dias por vez.`);
        if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });

        if (!(await empresasDoUsuario(req)).some((e) => Number(e.codigo) === empresa)) {
            return res.status(403).json({ message: 'Esta empresa não tem a integração com a Conciliadora ativa ou não está liberada para você.' });
        }

        const chaveCache = `${P()}|${empresa}|${inicio}|${fim}`;
        const guardado = cache.get(chaveCache);
        if (guardado && req.query.atualizar !== '1' && Date.now() - guardado.quando < CACHE_MS) return res.json(guardado.dados);

        const dados = await montarPrevia(empresa, inicio, fim);
        if (dados.erro) return res.status(dados.erro).json({ message: dados.message });
        cache.set(chaveCache, { quando: Date.now(), dados });
        while (cache.size > CACHE_MAXIMO) cache.delete(cache.keys().next().value);
        res.json(dados);
    } catch (erro) {
        if (erro instanceof conciliadora.ErroConciliadora) {
            return res.status(502).json({ message: `Não foi possível consultar a Conciliadora: ${erro.message}.` });
        }
        console.error('Erro em conciliacao_cartao.previa:', erro);
        res.status(500).json({ message: 'Erro ao montar a prévia da conciliação de cartões.' });
    }
};

// ---------- Fase 3: vínculo manual ----------

const LOG_VINCULO = {
    tabela: 'conciliacao_manual_conciliadora',
    entidade: 'Vínculo manual (Conciliadora)',
    rotulos: { pagamento: 'Pagamento na Conciliadora', lancamento: 'Lançamento de cartão' },
};

// Campos do pagamento (o restante do item é resultado da localização e é refeito a cada vínculo)
const CAMPOS_PAGAMENTO = Object.keys(localizacao.normalizar({}));
const soPagamento = (item) => Object.fromEntries(CAMPOS_PAGAMENTO.map((c) => [c, item[c]]));

/** Prévias guardadas da empresa que têm o pagamento (a mais recente primeiro). */
function previasComPagamento(empresa, id) {
    const achadas = [];
    for (const [chave, guardado] of cache) {
        if (!chave.startsWith(`${P()}|${empresa}|`)) continue;
        const item = guardado.dados.itens.find((i) => i.id.toLowerCase() === String(id).toLowerCase());
        if (item) achadas.push({ guardado, item });
    }
    return achadas.sort((a, b) => b.guardado.quando - a.guardado.quando);
}

async function validarVinculo(req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res), null;
    const empresa = Number((req.body && req.body.empresa) || req.query.empresa) || 0;
    const id = texto((req.body && req.body.id) || req.query.id);
    const empresas = await empresasDoUsuario(req);
    if (!empresas.some((e) => Number(e.codigo) === empresa)) {
        return res.status(403).json({ message: 'Esta empresa não tem a integração com a Conciliadora ativa ou não está liberada para você.' }), null;
    }
    if (!(await vinculoManual.existeTabela())) {
        return res.status(409).json({ message: 'Esta base ainda não tem a tabela de vínculo manual da Conciliadora. Atualize o SAX desktop.' }), null;
    }
    const previas = previasComPagamento(empresa, id);
    if (!previas.length) return res.status(409).json({ message: 'A prévia deste período não está mais guardada. Clique em "Consultar de novo" e tente outra vez.' }), null;
    return { empresa, id: previas[0].item.id, previas, empresas, permitidas: empresas.map((e) => Number(e.codigo)) };
}

/** Localiza de novo o pagamento e atualiza todas as prévias guardadas que o têm. */
async function relocalizar(contexto) {
    const conf = await conciliadora.configuracao(contexto.empresa);
    const [novo] = await localizacao.localizar(contexto.empresa, [soPagamento(contexto.previas[0].item)], { margem: conf ? conf.margem : 0 });
    await completar([novo]);
    let resumo = null;
    for (const { guardado } of contexto.previas) {
        const lista = guardado.dados.itens;
        const i = lista.findIndex((x) => x.id === novo.id);
        if (i >= 0) lista[i] = novo;
        guardado.dados.resumo = resumir(lista);
        resumo = resumo || guardado.dados.resumo;
    }
    return { item: novo, resumo };
}

const descreverLancamento = (l) => (l ? `${l.id} - ${l.documento || 'sem título'} (${l.conta}, ${l.cartao}, R$ ${l.valor_bruto.toFixed(2).replace('.', ',')})` : '');

module.exports.candidatos = async function (req, res) {
    try {
        const ctx = await validarVinculo(req, res);
        if (!ctx) return;
        const filiais = req.query.escopo === 'todas' ? ctx.permitidas : [ctx.empresa];
        const r = await vinculoManual.buscarCandidatos({
            filiais, pagamento: ctx.previas[0].item, busca: req.query.texto, offset: req.query.offset, limit: req.query.limit,
        });
        // Marca os lançamentos que já são de outro pagamento (vínculo manual ou localizado na prévia)
        const manuais = await vinculoManual.vinculosDosLancamentos(r.data.map((l) => l.id));
        const daPrevia = new Map(ctx.previas[0].guardado.dados.itens.filter((i) => i.lancamento && i.id !== ctx.id).map((i) => [i.lancamento.id, i]));
        for (const l of r.data) {
            if (manuais[l.id] && manuais[l.id].toLowerCase() !== ctx.id.toLowerCase()) l.em_uso = 'vinculo_manual';
            else if (daPrevia.has(l.id)) l.em_uso = 'outro_pagamento';
        }
        res.json(r);
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.candidatos:', erro);
        res.status(500).json({ message: 'Erro ao buscar os lançamentos de cartão.' });
    }
};

module.exports.vincular = async function (req, res) {
    try {
        const ctx = await validarVinculo(req, res);
        if (!ctx) return;
        const movimento = Number(req.body.movimento_cartao_id) || 0;
        const lanc = await vinculoManual.lancamento(movimento);
        if (!lanc) return res.status(422).json({ message: 'Lançamento de cartão não encontrado (ou sem título e cartão da conta cadastrados).' });
        if (!ctx.permitidas.includes(Number(lanc.filial))) return res.status(403).json({ message: 'Este lançamento é de uma empresa que não está liberada para você.' });
        // Mesmas regras do desktop: lançamento baixado não pode ser vinculado; nem o que já é de outro pagamento
        if (lanc.baixado) return res.status(409).json({ message: 'O lançamento selecionado já foi baixado/processado anteriormente.' });
        const outro = (await vinculoManual.vinculosDosLancamentos([movimento]))[movimento];
        if (outro && outro.toLowerCase() !== ctx.id.toLowerCase()) {
            return res.status(409).json({ message: `Este lançamento já está vinculado manualmente ao pagamento ${outro} da Conciliadora.` });
        }
        const naPrevia = ctx.previas[0].guardado.dados.itens.find((i) => i.id !== ctx.id && i.lancamento && i.lancamento.id === movimento);
        if (naPrevia) {
            return res.status(409).json({ message: `Este lançamento já foi localizado para outro pagamento desta prévia (NSU ${naPrevia.nsu || '-'}, pagamento de ${naPrevia.data_pagamento ? naPrevia.data_pagamento.split('-').reverse().join('/') : '-'}).` });
        }

        const antes = await vinculoManual.vinculoDoPagamento(ctx.id);
        const lancAntes = antes ? await vinculoManual.lancamento(antes.mov) : null;
        const { id: registroId } = await vinculoManual.gravar(ctx.id, movimento);
        await auditoria.registrar(req, {
            ...LOG_VINCULO, registroId, acao: antes ? 'A' : 'I', descricao: `pagamento ${ctx.id}`,
            antes: antes ? { pagamento: ctx.id, lancamento: descreverLancamento(lancAntes) || String(antes.mov) } : null,
            depois: { pagamento: ctx.id, lancamento: descreverLancamento(lanc) },
        });
        const r = await relocalizar(ctx);
        res.json({ message: 'Vínculo gravado.', ...r });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.vincular:', erro);
        res.status(500).json({ message: 'Erro ao gravar o vínculo manual.' });
    }
};

module.exports.desvincular = async function (req, res) {
    try {
        const ctx = await validarVinculo(req, res);
        if (!ctx) return;
        const antes = await vinculoManual.vinculoDoPagamento(ctx.id);
        if (!antes) return res.status(404).json({ message: 'Este pagamento não tem vínculo manual.' });
        const lancAntes = await vinculoManual.lancamento(antes.mov);
        await vinculoManual.remover(antes.id);
        await auditoria.registrar(req, {
            ...LOG_VINCULO, registroId: antes.id, acao: 'E', descricao: `pagamento ${ctx.id}`,
            antes: { pagamento: ctx.id, lancamento: descreverLancamento(lancAntes) || String(antes.mov) }, depois: null,
        });
        const r = await relocalizar(ctx);
        res.json({ message: 'Vínculo removido.', ...r });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.desvincular:', erro);
        res.status(500).json({ message: 'Erro ao remover o vínculo manual.' });
    }
};
