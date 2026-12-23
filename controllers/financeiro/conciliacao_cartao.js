const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const conciliadora = require('../../services/financeiro/conciliadora/cliente_http');
const localizacao = require('../../services/financeiro/conciliadora/localizacao');
const vinculoManual = require('../../services/financeiro/conciliadora/vinculo_manual');
const baixa = require('../../services/financeiro/conciliadora/baixa');
const ajustes = require('../../services/financeiro/conciliadora/ajustes');
const iuguLeitor = require('../../services/financeiro/iugu/leitor');
const iuguLocalizacao = require('../../services/financeiro/iugu/localizacao');
const crypto = require('crypto');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const logAlteracao = require('../geral/log_alteracao');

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
 *   POST   /conciliacao_cartao/conciliar { empresa, data_inicial, data_final, ids }     baixa os pagamentos (fase 4)
 *   GET    /conciliacao_cartao/conciliacoes?empresa=                                  lotes de conciliação (histórico)
 *   GET    /conciliacao_cartao/conciliacoes/:id                                        itens do lote
 *   GET    /conciliacao_cartao/historico?empresa=&id=                                  histórico do pagamento (vínculo e lotes)
 *   GET    /conciliacao_cartao/conciliacoes/:id/historico                              histórico do lote
 *   POST   /conciliacao_cartao/conciliacoes/:id/estornar                               estorna o lote (433.88 e 158.03)
 *   GET    /conciliacao_cartao/avisos      pagamentos prontos para conciliar por empresa (aviso no menu, fase 5)
 *   GET    /conciliacao_cartao/ajustes/contas?empresa=[&data_inicial=&data_final=]     contas de cartão para os ajustes
 *   POST   /conciliacao_cartao/ajustes/lancar { empresa, data_inicial, data_final, ids, conta }
 *       ajustes da adquirente lançados como despesa já baixada e conciliada (services/financeiro/conciliadora/ajustes.js)
 *
 *   POST   /conciliacao_cartao/arquivo { empresa, conta, nome, conteudo }               planilha de movimento da Iugu
 *       a prévia vem da planilha (services/financeiro/iugu/), sem a Conciliadora; vincular, conciliar, lançar ajustes,
 *       exportar e estornar são os mesmos, com `arquivo` (a chave devolvida) no lugar do período. A planilha não é
 *       guardada: fica só a prévia na memória; importar de novo mostra o que já foi conciliado em "Já baixados".
 *
 * Mesma permissão da tela do desktop (Integrações SAX > Conciliar Dados XKEY Conciliação).
 */

// Cadastros > Colaboradores > Permissões de Acesso > Aba Venda e Faturamento > Configurações > 433 - Integrações SAX
const PERMISSAO_CONSULTAR = '433.87';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const DIAS_MAXIMO = 31;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAXIMO = 20;
const cache = new Map();

const texto = (v) => String(v ?? '').trim();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

function semPermissao(res) {
    return res.status(403).json({
        message: `Você não tem permissão para consultar a conciliação de cartões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Conciliar Dados MaestriaTech Conciliação (${PERMISSAO_CONSULTAR})</small>`,
    });
}

/**
 * Empresas da tela: com a integração Conciliadora ativa (`conciliadora`) ou com conta de cartão ativa (importação da
 * planilha da Iugu). Quem não é supervisor vê só as filiais liberadas para ele.
 */
async function empresasDaTela(req) {
    const restringir = !helper.ehSupervisor(req.supervisor) && !req.restrito;
    const lista = await consultar(`
        SELECT x.* FROM (
            SELECT e.FILIAL AS codigo, e.NOME_FANTASIA AS nome_fantasia, e.RAZAO_SOCIAL AS razao_social,
                   EXISTS (SELECT 1 FROM ${P()}_principal.integracao_conciliadora i WHERE i.EMPRESA_ID = e.FILIAL AND i.ATIVO = 'S') AS conciliadora,
                   EXISTS (SELECT 1 FROM ${FIN()}.ct_mvto m JOIN ${FIN()}.ct_cartao c ON c.CONTA = m.CODIGO AND IFNULL(c.ATIVO, 'S') = 'S'
                            WHERE m.FILIAL = e.FILIAL AND m.ATIVA = 'S') AS cartoes
              FROM ${P()}_principal.empresas e
              ${restringir ? `WHERE e.FILIAL IN (SELECT uf.LIG_ID_FILIAL FROM ${P()}_principal.usuario_filial uf WHERE uf.LIG_ID_USUARIO = :usuario)` : ''}
        ) x WHERE x.conciliadora = 1 OR x.cartoes = 1 ORDER BY x.codigo
    `, { usuario: Number(req.userId) || 0 });
    return lista.map((e) => ({ ...e, conciliadora: Number(e.conciliadora) === 1 }));
}

/** Só as com a integração Conciliadora ativa (consulta à Conciliadora e avisos do menu). */
const empresasDoUsuario = async (req) => (await empresasDaTela(req)).filter((e) => e.conciliadora);

const SEM_EMPRESA = 'Esta empresa não está liberada para você ou não tem conta de cartão ativa.';

/** Chave da prévia guardada: a do arquivo importado (quando informada) ou a do período consultado. */
const chavePrevia = (empresa, { arquivo, inicio, fim }) => `${bancoEmpresa.chave()}|${empresa}|${arquivo ? `arquivo:${arquivo}` : `${inicio}|${fim}`}`;

function guardarPrevia(chave, dados) {
    cache.set(chave, { quando: Date.now(), dados });
    while (cache.size > CACHE_MAXIMO) cache.delete(cache.keys().next().value);
}

module.exports.empresas = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const lista = await empresasDaTela(req);
        res.json({ data: lista.map((e) => ({ codigo: e.codigo, nome: texto(e.nome_fantasia) || texto(e.razao_social), conciliadora: e.conciliadora })) });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.empresas:', erro);
        res.status(500).json({ message: 'Erro ao listar as empresas.' });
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
    await completar(itens, empresaId);
    return {
        empresa: Number(empresaId), data_inicial: inicio, data_final: fim, margem: conf.margem, com_pix: comPix,
        consultado_em: new Date().toISOString(), resumo: resumir(itens), itens,
    };
}

/**
 * Grupo da tela e pendências que impedirão a baixa (fase 4), só dos prontos para conciliar. Ajuste da adquirente já
 * lançado como despesa (lote de ajustes): grupo "baixados", com o lote e o título em `despesa`.
 */
async function completar(itens, empresa) {
    const contas = await configuracaoDasContas([...new Set(itens.filter((i) => i.lancamento).map((i) => i.lancamento.conta_id))]);
    const semVinculo = itens.filter((i) => i.ajuste && !i.lancamento);
    const lancados = semVinculo.length && empresa ? await ajustes.lancados(empresa, semVinculo.map((i) => i.id)) : new Map();
    for (const i of itens) {
        delete i.pendencias;
        const despesa = i.ajuste && !i.lancamento ? lancados.get(ajustes.chaveId(i.id)) : null;
        if (despesa) {
            Object.assign(i, { despesa, ja_baixado: true, conciliacao_id: despesa.lote, grupo: 'baixados', motivo: 'ajuste_lancado' });
            continue;
        }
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
        else if (i.ajuste) { i.grupo = 'ajustes'; i.motivo = 'ajuste_adquirente'; }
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
    for (const g of ['prontos', 'atencao', 'nao_localizados', 'ajustes', 'baixados']) resumo[g] = resumoDe(itens.filter((i) => i.grupo === g));
    resumo.prontos.com_pendencia = itens.filter((i) => i.grupo === 'prontos' && i.pendencias).length;
    return resumo;
}

module.exports.previa = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const empresa = Number(req.query.empresa) || 0;
        const arquivo = texto(req.query.arquivo);
        if (arquivo) {
            if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
            const importado = cache.get(chavePrevia(empresa, { arquivo }));
            if (!importado) return res.status(409).json({ message: 'A planilha importada não está mais guardada. Importe o arquivo de novo.' });
            return res.json(importado.dados);
        }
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

        const chaveCache = `${bancoEmpresa.chave()}|${empresa}|${inicio}|${fim}`;
        const guardado = cache.get(chaveCache);
        if (guardado && req.query.atualizar !== '1' && Date.now() - guardado.quando < CACHE_MS) return res.json(guardado.dados);

        const dados = await montarPrevia(empresa, inicio, fim);
        if (dados.erro) return res.status(dados.erro).json({ message: dados.message });
        cache.set(chaveCache, { quando: Date.now(), dados });
        guardarAviso(dados);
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

// ---------- Planilha de movimento da Iugu ----------

const ARQUIVO_MAXIMO = 10 * 1024 * 1024;

module.exports.importarArquivo = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const b = req.body || {};
        const empresa = Number(b.empresa) || 0;
        const nome = texto(b.nome).slice(0, 150);
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        const conta = (await ajustes.contas(empresa)).find((c) => c.id === Number(b.conta));
        if (!conta) return res.status(422).json({ message: 'Escolha a conta movimento da Iugu (conta ativa desta empresa, com cartões cadastrados).' });
        if (!/\.(xls|xlsx|csv|txt)$/i.test(nome)) return res.status(422).json({ message: 'Escolha a planilha de movimento da Iugu em XLS, XLSX ou CSV.' });
        const buffer = Buffer.from(String(b.conteudo || ''), 'base64');
        if (!buffer.length) return res.status(422).json({ message: 'O arquivo está vazio.' });
        if (buffer.length > ARQUIVO_MAXIMO) return res.status(422).json({ message: 'O arquivo passa de 10 MB: exporte um período menor.' });

        const lido = iuguLeitor.ler(buffer, nome);
        const itens = await iuguLocalizacao.localizar(empresa, conta.id, lido.itens);
        await completar(itens, empresa);
        const arquivo = crypto.createHash('sha256').update(`${conta.id}|`).update(buffer).digest('hex').slice(0, 32);
        const dados = {
            origem: 'iugu', arquivo, arquivo_nome: nome, conta: { id: conta.id, nome: conta.nome, taxa_configurada: conta.taxa_configurada },
            empresa, data_inicial: lido.data_inicial, data_final: lido.data_final, margem: iuguLocalizacao.MARGEM, com_pix: false,
            saldo: lido.saldo, linhas: lido.linhas, ignoradas: lido.ignoradas,
            consultado_em: new Date().toISOString(), resumo: resumir(itens), itens,
        };
        guardarPrevia(chavePrevia(empresa, { arquivo }), dados);
        res.json(dados);
    } catch (erro) {
        if (erro instanceof iuguLeitor.ErroArquivo) return res.status(422).json({ message: erro.message });
        console.error('Erro em conciliacao_cartao.importarArquivo:', erro);
        res.status(500).json({ message: 'Erro ao ler a planilha da Iugu. Nada foi gravado.' });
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
        if (!chave.startsWith(`${bancoEmpresa.chave()}|${empresa}|`)) continue;
        const item = guardado.dados.itens.find((i) => i.id.toLowerCase() === String(id).toLowerCase());
        if (item) achadas.push({ guardado, item });
    }
    return achadas.sort((a, b) => b.guardado.quando - a.guardado.quando);
}

async function validarVinculo(req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res), null;
    const empresa = Number((req.body && req.body.empresa) || req.query.empresa) || 0;
    const id = texto((req.body && req.body.id) || req.query.id);
    const empresas = await empresasDaTela(req);
    if (!empresas.some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA }), null;
    if (!(await vinculoManual.existeTabela())) {
        return res.status(409).json({ message: 'Esta base ainda não tem a tabela de vínculo manual da Conciliadora. Atualize o MaestriaTech desktop.' }), null;
    }
    const previas = previasComPagamento(empresa, id);
    if (!previas.length) return res.status(409).json({ message: 'A prévia não está mais guardada. Clique em "Consultar de novo" e tente outra vez.' }), null;
    return { empresa, id: previas[0].item.id, previas, empresas, permitidas: empresas.map((e) => Number(e.codigo)) };
}

/** Localiza de novo o pagamento e atualiza todas as prévias guardadas que o têm. */
async function relocalizar(contexto) {
    const { origem, conta } = contexto.previas[0].guardado.dados;
    const pagamento = soPagamento(contexto.previas[0].item);
    let novo;
    if (origem === 'iugu') [novo] = await iuguLocalizacao.localizar(contexto.empresa, conta.id, [pagamento]);
    else {
        const conf = await conciliadora.configuracao(contexto.empresa);
        [novo] = await localizacao.localizar(contexto.empresa, [pagamento], { margem: conf ? conf.margem : 0 });
    }
    await completar([novo], contexto.empresa);
    let resumo = null;
    for (const { guardado } of contexto.previas) {
        const lista = guardado.dados.itens;
        const i = lista.findIndex((x) => x.id === novo.id);
        if (i >= 0) lista[i] = novo;
        guardado.dados.resumo = resumir(lista);
        guardarAviso(guardado.dados);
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
        const { item } = ctx.previas[0];
        const daIugu = ctx.previas[0].guardado.dados.origem === 'iugu';
        const r = await vinculoManual.buscarCandidatos({
            filiais, pagamento: daIugu ? { ...item, data_venda: iuguLocalizacao.vendaAproximada(item) } : item, busca: req.query.texto, offset: req.query.offset, limit: req.query.limit,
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
        if (ctx.previas[0].item.despesa) {
            return res.status(409).json({ message: `Este ajuste já foi lançado como despesa (lote ${ctx.previas[0].item.despesa.lote}). Estorne o lote para vinculá-lo a um lançamento.` });
        }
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

// ---------- Fase 4: baixa e estorno ----------

// Estorno: as duas permissões que o desktop confere (Integrações SAX e Movimento de cartões > Conciliar)
const PERMISSOES_ESTORNO = [
    ['433.88', 'Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech', 'Estornar Dados MaestriaTech Conciliação'],
    ['158.03', 'Aba Financeiro &gt; Movimentação &gt; Movimento de cartões &gt; 158 - Conciliar', 'Estornar'],
];
const CAMINHO_BASE = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';

const LOG_LOTE = {
    tabela: 'conciliacao_conciliadora',
    entidade: 'Conciliação de cartões (Conciliadora)',
    rotulos: { empresa: 'Empresa', periodo: 'Período de pagamento', pagamentos: 'Pagamentos', valor_bruto: 'Valor bruto', status: 'Situação' },
};

function limparPrevias(empresa) {
    for (const chave of [...cache.keys()]) if (chave.startsWith(`${bancoEmpresa.chave()}|${empresa}|`)) cache.delete(chave);
    // O aviso do menu passa a contar sem os pagamentos que acabaram de ser conciliados/estornados
    if (typeof atualizarAvisoEmpresa === 'function') atualizarAvisoEmpresa(Number(empresa)).catch(() => {});
}

/** Limpa o cache em memória de prévias e avisos da Conciliadora desta empresa (ex.: após salvar a integração). */
function limparCacheEmpresa(empresa) {
    const id = Number(empresa);
    const prefixo = `${bancoEmpresa.chave()}|${id}|`;
    for (const chave of [...cache.keys()]) {
        if (chave.startsWith(prefixo) && !chave.startsWith(`${prefixo}arquivo:`)) cache.delete(chave);
    }
    avisos.delete(`${bancoEmpresa.chave()}|${id}`);
}
module.exports.limparCacheEmpresa = limparCacheEmpresa;

async function gravarLogsDesktop(req, logs) {
    for (const [acao, historico] of logs) await auditoria.logDesktop(req, acao, historico);
}

function responderErroBaixa(res, erro, acao) {
    if (erro instanceof baixa.ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
    console.error(`Erro em conciliacao_cartao.${acao}:`, erro);
    const oQue = { conciliar: 'conciliar os pagamentos', lancarAjustes: 'lançar os ajustes como despesa' }[acao] || 'estornar a conciliação';
    return res.status(500).json({ message: `Erro ao ${oQue}. Nada foi gravado.` });
}

module.exports.conciliar = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const empresa = Number(req.body.empresa) || 0;
        const arquivo = texto(req.body.arquivo);
        let inicio = texto(req.body.data_inicial);
        let fim = texto(req.body.data_final) || inicio;
        const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(texto).filter(Boolean))];
        if (!ids.length) return res.status(422).json({ message: 'Selecione os pagamentos a conciliar.' });
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        const guardado = cache.get(chavePrevia(empresa, { arquivo, inicio, fim }));
        if (!guardado) return res.status(409).json({ message: 'A prévia não está mais guardada. Clique em "Consultar de novo" e confira antes de conciliar.' });
        // Planilha importada: o período do lote é o do arquivo
        if (arquivo) ({ data_inicial: inicio, data_final: fim } = guardado.dados);

        // Mesmas conferências do desktop antes de gravar: todos localizados, em aberto e com as contas configuradas
        const porId = new Map(guardado.dados.itens.map((i) => [i.id.toLowerCase(), i]));
        const itens = [];
        const problemas = [];
        for (const id of ids) {
            const i = porId.get(id.toLowerCase());
            if (!i) problemas.push(`${id}: não está na prévia`);
            else if (i.grupo !== 'prontos') problemas.push(`NSU ${i.nsu || '-'} (${i.data_pagamento.split('-').reverse().join('/')}): não está pronto para conciliar`);
            else if (i.pendencias) problemas.push(`NSU ${i.nsu || '-'} (${i.data_pagamento.split('-').reverse().join('/')}): tem pendência para a baixa`);
            else itens.push(i);
        }
        // Dois pagamentos no mesmo lançamento creditariam a conta duas vezes
        const porLancamento = new Map();
        for (const i of itens) {
            if (porLancamento.has(i.lancamento.id)) problemas.push(`NSU ${i.nsu || '-'}: o lançamento ${i.lancamento.id} também está em outro pagamento selecionado`);
            porLancamento.set(i.lancamento.id, i);
        }
        if (problemas.length) return res.status(422).json({ message: `Nenhum pagamento foi conciliado. Revise: ${problemas.slice(0, 10).join('; ')}${problemas.length > 10 ? '…' : ''}`, problemas });

        const r = await baixa.conciliar({
            empresa, inicio, fim, itens, conteudoJson: JSON.stringify(guardado.dados.itens.map(soPagamento)),
        });
        await gravarLogsDesktop(req, r.logs);
        const total = Math.round(itens.reduce((t, i) => t + i.valor_bruto, 0) * 100) / 100;
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: r.conciliacao_id, acao: 'I', descricao: `empresa ${empresa}${arquivo ? ` - planilha da Iugu ${guardado.dados.arquivo_nome}` : ''}`,
            depois: {
                empresa, periodo: `${inicio.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}`,
                pagamentos: itens.length, valor_bruto: total.toFixed(2), status: 'PROCESSADO',
            },
        });
        limparPrevias(empresa);
        res.json({ message: `${itens.length} pagamento(s) conciliado(s) no lote ${r.conciliacao_id}.`, conciliacao_id: r.conciliacao_id, quantidade: itens.length, valor_bruto: total });
    } catch (erro) {
        responderErroBaixa(res, erro, 'conciliar');
    }
};

async function loteDaEmpresa(req, res, id) {
    const [lote] = await consultar(`SELECT ID AS id, EMPRESA_ID AS empresa, STATUS AS status FROM ${P()}_principal.conciliacao_conciliadora WHERE ID = :id`, { id: Number(id) || 0 });
    if (!lote) return res.status(404).json({ message: `Conciliação ${id} não encontrada.` }), null;
    if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === Number(lote.empresa))) {
        return res.status(403).json({ message: 'Esta conciliação é de uma empresa que não está liberada para você.' }), null;
    }
    return lote;
}

module.exports.conciliacoes = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const empresa = Number(req.query.empresa) || 0;
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        const lista = await baixa.lotes(empresa, { limite: req.query.limite });
        res.json({ data: lista.map((l) => ({ ...l, itens: Number(l.itens), valor_bruto: Number(l.valor_bruto) })) });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.conciliacoes:', erro);
        res.status(500).json({ message: 'Erro ao listar as conciliações.' });
    }
};

module.exports.itensConciliacao = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const lote = await loteDaEmpresa(req, res, req.params.id);
        if (!lote) return;
        const deAjustes = await baixa.itensDeAjustes(lote.id);
        if (deAjustes) return res.json({ tipo: 'ajustes', data: deAjustes });
        const itens = await baixa.itensDoLote(lote.id);
        res.json({
            tipo: 'pagamentos',
            data: itens.map((i) => ({
                movimento_cartao_id: i.mov, registro: i.registro, baixado: i.baixado === 'S', valor_bruto: Number(i.valor_bruto) || 0,
                valor_liquido: Number(i.valor_liquido) || 0, taxa: Number(i.juros) || 0, parcela: i.parcela, conta_id: i.conta_id,
                conta: texto(i.conta), cartao: texto(i.cartao), conta_receber_id: i.conta_receber_id, documento: texto(i.documento),
                valor_antecipacao: Number(i.valor_antecipacao) || 0,
            })),
        });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.itensConciliacao:', erro);
        res.status(500).json({ message: 'Erro ao listar os itens da conciliação.' });
    }
};

/** Histórico de um pagamento da prévia: vínculo manual e lotes em que foi conciliado ou lançado. Exige também a 065.01. */
module.exports.historico = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const empresa = Number(req.query.empresa) || 0;
        const id = texto(req.query.id);
        if (!id) return res.status(422).json({ message: 'Informe o pagamento.' });
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        // O vínculo manual não guarda a empresa: o pagamento precisa estar numa prévia dela ou num lote dela
        const daPrevia = previasComPagamento(empresa, id).length > 0;
        const lotes = await baixa.lotesDoPagamento(empresa, id);
        if (!daPrevia && !lotes.length) return res.status(409).json({ message: 'A prévia não está mais guardada. Clique em "Consultar de novo" e tente outra vez.' });
        await logAlteracao.historicoAgrupado(req, res, [
            { tabela: LOG_VINCULO.tabela, parte: 'Vínculo manual', resumos: [`(pagamento ${id})`] },
            { tabela: LOG_LOTE.tabela, parte: 'Lote', comCodigo: true, ids: lotes },
        ]);
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.historico:', erro);
        res.status(500).json({ message: 'Erro ao consultar o histórico do pagamento.' });
    }
};

/** Histórico do lote (gravação e estorno). Exige também a 065.01. */
module.exports.historicoConciliacao = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissao(res);
        const lote = await loteDaEmpresa(req, res, req.params.id);
        if (!lote) return;
        await logAlteracao.historicoAgrupado(req, res, [{ tabela: LOG_LOTE.tabela, parte: 'Lote', comCodigo: true, ids: [lote.id] }]);
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.historicoConciliacao:', erro);
        res.status(500).json({ message: 'Erro ao consultar o histórico da conciliação.' });
    }
};

module.exports.estornar = async function (req, res) {
    try {
        for (const [codigo, caminho, funcao] of PERMISSOES_ESTORNO) {
            if (!await helper.verificarPermissao(codigo, req.userId)) {
                return res.status(403).json({
                    message: `Você não tem permissão para estornar conciliações de cartão.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_BASE}${caminho} &gt; Marcar ${funcao} (${codigo})</small>`,
                });
            }
        }
        const lote = await loteDaEmpresa(req, res, req.params.id);
        if (!lote) return;
        const r = await baixa.estornar(lote.id);
        await gravarLogsDesktop(req, r.logs);
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: lote.id, acao: 'A', descricao: `empresa ${lote.empresa}`,
            antes: { status: 'PROCESSADO' }, depois: { status: 'ESTORNADO' },
        });
        limparPrevias(lote.empresa);
        res.json({ message: r.ajustes ? `Lote ${lote.id} estornado (${r.itens.length} despesa(s) de ajuste excluída(s)).` : `Conciliação ${lote.id} estornada (${r.itens.length} pagamento(s)).`, itens: r.itens.length });
    } catch (erro) {
        responderErroBaixa(res, erro, 'estornar');
    }
};

// ---------- Ajustes da adquirente lançados como despesa ----------
// Cada ajuste (valor negativo, sem venda) vira um título a pagar já baixado e conciliado na conta de cartão escolhida,
// com o fornecedor e o tipo de pagamento da taxa da conta e o plano/centro da conta ou os escolhidos na janela (services/financeiro/conciliadora/ajustes.js).

const LOG_AJUSTES = {
    tabela: 'conciliacao_conciliadora',
    entidade: 'Ajustes da adquirente (Conciliadora)',
    rotulos: {
        empresa: 'Empresa', periodo: 'Período de pagamento', ajustes: 'Ajustes lançados', valor: 'Valor das despesas',
        conta: 'Conta movimento', plano: 'Plano financeiro', centro: 'Centro de custo', titulos: 'Contas a pagar geradas', status: 'Situação',
    },
};

function semPermissaoLancar(res) {
    return res.status(403).json({
        message: `Você não tem permissão para lançar os ajustes da adquirente como despesa.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Conciliar Dados MaestriaTech Conciliação (${PERMISSAO_CONSULTAR})</small>`,
    });
}

/** Conta de cartão mais usada pelos lançamentos localizados da prévia guardada (padrão da janela de lançamento). */
function contaMaisUsada(empresa, inicio, fim) {
    const guardado = inicio ? cache.get(`${bancoEmpresa.chave()}|${empresa}|${inicio}|${fim || inicio}`) : null;
    if (!guardado) return 0;
    const usos = new Map();
    for (const i of guardado.dados.itens) if (i.lancamento) usos.set(i.lancamento.conta_id, (usos.get(i.lancamento.conta_id) || 0) + 1);
    return [...usos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}

module.exports.contasAjustes = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissaoLancar(res);
        const empresa = Number(req.query.empresa) || 0;
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        const lista = await ajustes.contas(empresa);
        const usada = contaMaisUsada(empresa, texto(req.query.data_inicial), texto(req.query.data_final));
        const padrao = (lista.find((c) => c.id === Number(usada)) || lista.find((c) => c.integrando && c.taxa_configurada)
            || lista.find((c) => c.taxa_configurada) || lista[0] || {}).id || null;
        res.json({ data: lista, padrao });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.contasAjustes:', erro);
        res.status(500).json({ message: 'Erro ao listar as contas de cartão.' });
    }
};

module.exports.lancarAjustes = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return semPermissaoLancar(res);
        const empresa = Number(req.body.empresa) || 0;
        const arquivo = texto(req.body.arquivo);
        let inicio = texto(req.body.data_inicial);
        let fim = texto(req.body.data_final) || inicio;
        const conta = Number(req.body.conta) || 0;
        // Plano e centro escolhidos na janela (opcionais; sem eles valem os da taxa da conta; centro 0 = sem centro)
        const vazio = (v) => v === undefined || v === null || v === '';
        const plano = vazio(req.body.plano) ? undefined : Number(req.body.plano) || 0;
        const centro = vazio(req.body.centro) ? undefined : Number(req.body.centro) || 0;
        if (plano !== undefined && !(plano > 0)) return res.status(422).json({ message: 'Escolha o plano financeiro das despesas.' });
        const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(texto).filter(Boolean))];
        if (!ids.length) return res.status(422).json({ message: 'Selecione os ajustes a lançar.' });
        if (!conta) return res.status(422).json({ message: 'Escolha a conta de cartão onde a adquirente debitou os ajustes.' });
        if (!(await empresasDaTela(req)).some((e) => Number(e.codigo) === empresa)) return res.status(403).json({ message: SEM_EMPRESA });
        const guardado = cache.get(chavePrevia(empresa, { arquivo, inicio, fim }));
        if (!guardado) return res.status(409).json({ message: 'A prévia não está mais guardada. Clique em "Consultar de novo" e confira antes de lançar.' });
        if (arquivo) ({ data_inicial: inicio, data_final: fim } = guardado.dados);

        // Tudo ou nada: só ajustes da adquirente ainda não lançados
        const porId = new Map(guardado.dados.itens.map((i) => [i.id.toLowerCase(), i]));
        const itens = [];
        const problemas = [];
        for (const id of ids) {
            const i = porId.get(id.toLowerCase());
            const nome = i ? `${i.resumo_venda ? `RV ${i.resumo_venda}` : i.id} (${(i.data_pagamento || '').split('-').reverse().join('/')})` : id;
            if (!i) problemas.push(`${id}: não está na prévia`);
            else if (i.despesa) problemas.push(`${nome}: já lançado como despesa no lote ${i.despesa.lote}`);
            else if (i.grupo !== 'ajustes') problemas.push(`${nome}: não é um ajuste da adquirente`);
            else itens.push(i);
        }
        if (problemas.length) {
            return res.status(422).json({ message: `Nenhum ajuste foi lançado. Revise: ${problemas.slice(0, 10).join('; ')}${problemas.length > 10 ? '…' : ''}`, problemas });
        }

        const r = await ajustes.lancar({ empresa, inicio, fim, itens, conta, plano, centro });
        await gravarLogsDesktop(req, r.logs);
        await auditoria.registrar(req, {
            ...LOG_AJUSTES, registroId: r.conciliacao_id, acao: 'I', descricao: `empresa ${empresa}${arquivo ? ` - planilha da Iugu ${guardado.dados.arquivo_nome}` : ''}`,
            depois: {
                empresa, periodo: `${inicio.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}`,
                ajustes: r.itens.map((x) => x.documento).join(', '), valor: r.total.toFixed(2), conta: `${r.conta.id} - ${r.conta.nome}`,
                plano: `${r.plano_id} - ${r.plano}`, centro: r.centro_id ? `${r.centro_id} - ${r.centro}` : 'Sem centro',
                titulos: r.itens.map((x) => x.ct_pagar).join(', '), status: 'PROCESSADO',
            },
        });
        limparPrevias(empresa);
        res.json({
            message: `${r.itens.length} ajuste(s) lançado(s) como despesa no lote ${r.conciliacao_id} (R$ ${r.total.toFixed(2).replace('.', ',')}).`,
            conciliacao_id: r.conciliacao_id, quantidade: r.itens.length, total: r.total, itens: r.itens,
        });
    } catch (erro) {
        responderErroBaixa(res, erro, 'lancarAjustes');
    }
};

// ---------- Fase 5: aviso de pagamentos prontos (menu) ----------
// A rotina agendada (services/financeiro/conciliadora/aviso_cron.js) consulta, para cada empresa com a integração
// ativa, o mesmo período que a tela abre (do dia 1 até hoje) e guarda o resumo e a prévia (a tela abre na hora).
// Só consulta: não concilia nem envia vendas. Sem resumo da empresa (ex.: rotina desligada), o endpoint dispara a
// consulta em segundo plano e responde o que já tiver.

const avisos = new Map();
const emAndamento = new Set();
const AVISO_VALIDADE_MS = 6 * 60 * 60 * 1000;

function periodoPadrao() {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const hoje = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    return { inicio: `${hoje.slice(0, 8)}01`, fim: hoje };
}

/** Resumo do aviso a partir de uma prévia do período padrão (dia 1 até hoje). */
function guardarAviso(dados) {
    const { inicio, fim } = periodoPadrao();
    if (dados.origem) return; // planilha importada não conta no aviso da Conciliadora
    if (dados.data_inicial !== inicio || dados.data_final !== fim) return;
    const r = dados.resumo;
    avisos.set(`${bancoEmpresa.chave()}|${dados.empresa}`, {
        empresa: dados.empresa, data_inicial: inicio, data_final: fim, consultado_em: dados.consultado_em,
        prontos: r.prontos.quantidade - r.prontos.com_pendencia, prontos_valor: r.prontos.valor_bruto,
        com_pendencia: r.prontos.com_pendencia, atencao: r.atencao.quantidade, nao_localizados: r.nao_localizados.quantidade,
    });
}

async function atualizarAvisoEmpresa(empresa) {
    const chaveAviso = `${bancoEmpresa.chave()}|${empresa}`;
    if (emAndamento.has(chaveAviso)) return;
    emAndamento.add(chaveAviso);
    try {
        const { inicio, fim } = periodoPadrao();
        const dados = await montarPrevia(empresa, inicio, fim);
        if (dados.erro) {
            avisos.set(chaveAviso, { empresa, erro: dados.message, consultado_em: new Date().toISOString() });
            return;
        }
        cache.set(`${bancoEmpresa.chave()}|${empresa}|${inicio}|${fim}`, { quando: Date.now(), dados });
        while (cache.size > CACHE_MAXIMO) cache.delete(cache.keys().next().value);
        guardarAviso(dados);
    } catch (erro) {
        avisos.set(chaveAviso, { empresa, erro: erro instanceof conciliadora.ErroConciliadora ? erro.message : 'falha ao consultar', consultado_em: new Date().toISOString() });
        if (!(erro instanceof conciliadora.ErroConciliadora)) console.error('Erro no aviso da Conciliadora, empresa', empresa, erro);
    } finally {
        emAndamento.delete(chaveAviso);
    }
}

/** Rotina agendada: todas as empresas com a integração ativa, uma de cada vez. */
async function atualizarAvisos() {
    const empresas = await consultar(`SELECT DISTINCT EMPRESA_ID AS empresa FROM ${P()}_principal.integracao_conciliadora WHERE ATIVO = 'S'`, {});
    for (const { empresa } of empresas) await atualizarAvisoEmpresa(Number(empresa));
    return empresas.length;
}
module.exports.atualizarAvisos = atualizarAvisos;

module.exports.avisos = async function (req, res) {
    try {
        if (!await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return res.json({ data: [], prontos: 0 });
        const empresas = await empresasDoUsuario(req);
        const lista = [];
        for (const e of empresas) {
            const aviso = avisos.get(`${bancoEmpresa.chave()}|${e.codigo}`);
            const vencido = !aviso || Date.now() - new Date(aviso.consultado_em).getTime() > AVISO_VALIDADE_MS || aviso.data_final !== periodoPadrao().fim;
            if (vencido) atualizarAvisoEmpresa(Number(e.codigo)).catch(() => {});
            if (aviso) lista.push({ ...aviso, nome: texto(e.nome_fantasia) || texto(e.razao_social) });
        }
        res.json({ data: lista, prontos: lista.reduce((t, a) => t + (a.prontos || 0), 0), atualizando: emAndamento.size > 0 });
    } catch (erro) {
        console.error('Erro em conciliacao_cartao.avisos:', erro);
        res.status(500).json({ message: 'Erro ao consultar os avisos da Conciliadora.' });
    }
};
