const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market), etapa 6a: anúncios de produto, grade e padronizado por empresa (Mais ações > Xkey
 * Marketplace; tela do desktop TFrmProdutoFilialPlug4Market + TFrmProdutoFilialCanaisPlug4Market).
 *
 * Tabelas do desktop (publico):
 *   <tipo>_plug4market_filial   uma linha por registro e empresa (o desktop cria ao gravar)
 *   <tipo>_plug4market_anuncio  os anúncios (SKU) do registro na empresa: PLUG4MARKET_ID (SKU), DESCRICAO, TABELA_PRECO_ID,
 *                               PRAZO_ADICIONAL (crossdocking), SALDO_FIXO, TIPO_SALDO, INTEGRAR_PLUG4MARKET ("Ativo") e
 *                               ATIVO_PAINEL ("Ativo no painel", vai como active)
 *   <tipo>_plug4market_canais   os canais de cada anúncio: CANAL_VENDA_ID (= principal.canais_vendas_plug4market.ID),
 *                               TABELA_PRECO_ID e PLUG4MARKET_ANNOUNCEMENT_ID (anúncio no Mercado Livre; a grade não tem)
 *
 * Diferenças conscientes em relação ao desktop (decisões de 19/12/2026):
 *   - os anúncios são atualizados pelo ID (o desktop apagava e recriava tudo, com IDs novos) e os canais pela diferença;
 *   - SKU repetido na mesma empresa é recusado (422): em outro registro do mesmo tipo e, entre produto e padronizado (os
 *     dois são itens vendidos), no outro tipo — a importação do pedido acharia dois itens para o mesmo SKU;
 *   - grava só as empresas enviadas, numa transação; só empresas com linha em integracao_plug4market e liberadas.
 */

const TIPOS = {
    produto: {
        nome: 'produto', filial: 'produto_plug4market_filial', anuncio: 'produto_plug4market_anuncio', canais: 'produto_plug4market_canais',
        coluna: 'PRODUTO_ID', origem: 'cad_prod', tabelaLog: 'cad_prod', entidade: 'Produto', ml: true, fotos: { tabela: 'fotos_prod', coluna: 'PRODUTO' },
    },
    grade: {
        nome: 'grade', filial: 'grade_plug4market_filial', anuncio: 'grade_plug4market_anuncio', canais: 'grade_plug4market_canais',
        coluna: 'GRADE_ID', origem: 'grades', tabelaLog: 'grades', entidade: 'Grade de produtos', ml: false, fotos: null,
    },
    padronizado: {
        nome: 'padronizado', filial: 'padronizado_plug4market_filial', anuncio: 'padronizado_plug4market_anuncio', canais: 'padronizado_plug4market_canais',
        coluna: 'PADRONIZADO_ID', origem: 'cad_padr', tabelaLog: 'cad_padr', entidade: 'Padronizado', ml: true, fotos: { tabela: 'fotos_padronizados', coluna: 'PADRONIZADO' },
    },
};
const ARTIGO = { produto: 'o produto', grade: 'a grade', padronizado: 'o padronizado' };
const TIPOS_SALDO = ['SALDO_REAL', 'DISPONIVEL', 'RESERVA', 'RESERVA_PERCENTUAL'];
const NOMES_SALDO = { SALDO_REAL: 'Saldo real', DISPONIVEL: 'Saldo disponível (crossdocking)', RESERVA: 'Saldo reserva', RESERVA_PERCENTUAL: 'Saldo reserva (%)' };
const TAMANHO_SKU = 100;
const TAMANHO_DESCRICAO = 250;
const TAMANHO_ANUNCIO_ML = 50;
const MAX_ANUNCIOS = 100;
const MAX_CANAIS = 50;
const PRAZO_MAXIMO = 999;
const SALDO_MAXIMO = 999999999;

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => { const t = texto(v); if (t === '') return null; const n = Number(t); return Number.isInteger(n) ? n : NaN; };
const decimal = (v) => { const t = texto(v).replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : NaN; };

/** Registro do SAX: { codigo, descricao, descricao_ecommerce, ativo, grade } ou null. */
async function registro(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    const extra = tipo === 'produto' ? ', IFNULL(GRADE, 0) AS grade' : '';
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, TRIM(IFNULL(DESCRICAO_ECOMMERCE, '')) AS descricao_ecommerce,
            IFNULL(ATIVO, 'S') AS ativo${extra} FROM ${B('publico')}.${t.origem} WHERE CODIGO = :id`, { id: Number(id) }, transaction);
    return r || null;
}

/** Empresas com a integração: [{ empresa, nome, ativo, processado_por, integracao_id, tabela_padrao }]. */
async function empresasDaIntegracao(transaction = null) {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ID) AS integracao_id, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web,
            MAX(IFNULL(i.TABELA_PRECO_PRODUTO_ID, 0)) AS tabela,
            COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_plug4market i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         WHERE IFNULL(i.EMPRESA_ID, 0) > 0
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`, {}, transaction);
    return linhas.map((l) => ({
        empresa: Number(l.empresa), integracao_id: Number(l.integracao_id), nome: l.nome, ativo: Number(l.ativo) === 1,
        processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP', tabela_padrao: Number(l.tabela) || 0,
    }));
}

/** Canais padrão de cada empresa (integracao_plug4market_canais): Map(empresa → [canal_id]). */
async function canaisPadrao(empresas, transaction = null) {
    const mapa = new Map(empresas.map((e) => [e.empresa, []]));
    const ids = empresas.map((e) => e.integracao_id).filter((x) => x > 0);
    if (!ids.length) return mapa;
    const linhas = await consultar(`SELECT c.INTEGRACAO_PLUG4MARKET_ID AS integracao, c.CANAL_VENDA_ID AS canal FROM ${B('principal')}.integracao_plug4market_canais c
          JOIN ${B('principal')}.canais_vendas_plug4market v ON v.ID = c.CANAL_VENDA_ID
         WHERE c.INTEGRACAO_PLUG4MARKET_ID IN (:ids) ORDER BY c.ID`, { ids }, transaction);
    for (const e of empresas) {
        mapa.set(e.empresa, [...new Set(linhas.filter((l) => Number(l.integracao) === e.integracao_id).map((l) => Number(l.canal)))]);
    }
    return mapa;
}

/** Canais de venda cadastrados (489): [{ id, codigo, descricao, ativo, tipo_listagem, tabela_preco_id }]. */
async function canaisCadastrados(transaction = null) {
    const linhas = await consultar(`SELECT ID AS id, CANAL_VENDA_ID AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo,
            IFNULL(TIPO_LISTAGEM, 'NENHUM') AS tipo_listagem, IFNULL(TABELA_PRECO_ID, 0) AS tabela_preco_id
          FROM ${B('principal')}.canais_vendas_plug4market ORDER BY DESCRICAO, ID`, {}, transaction);
    return linhas.map((l) => ({ ...l, id: Number(l.id), codigo: Number(l.codigo), tabela_preco_id: Number(l.tabela_preco_id) || 0 }));
}

/** Tabelas de preços: Map(codigo → descricao). */
async function tabelasPreco(codigos, transaction = null) {
    const lista = [...new Set(codigos.filter((c) => Number(c) > 0).map(Number))];
    if (!lista.length) return new Map();
    const linhas = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${B('publico')}.tab_precos WHERE CODIGO IN (:lista)`, { lista }, transaction);
    return new Map(linhas.map((l) => [Number(l.codigo), l.descricao || '']));
}

/** Anúncios do registro nas empresas pedidas: Map(empresa → { configurado, anuncios: [...] }). */
async function anuncios(tipo, id, empresas, transaction = null) {
    const t = TIPOS[tipo];
    const mapa = new Map(empresas.map((e) => [Number(e), { configurado: false, anuncios: [] }]));
    if (!empresas.length) return mapa;
    const filiais = await consultar(`SELECT DISTINCT EMPRESA_ID AS empresa FROM ${B('publico')}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas)`,
        { id: Number(id), empresas }, transaction);
    filiais.forEach((f) => { const v = mapa.get(Number(f.empresa)); if (v) v.configurado = true; });
    const lista = await consultar(`SELECT ID AS id, EMPRESA_ID AS empresa, TRIM(IFNULL(PLUG4MARKET_ID, '')) AS sku, IFNULL(DESCRICAO, '') AS descricao,
            IFNULL(TABELA_PRECO_ID, 0) AS tabela_preco_id, IFNULL(PRAZO_ADICIONAL, 0) AS prazo_adicional, IFNULL(SALDO_FIXO, 0) AS saldo_fixo,
            IFNULL(TIPO_SALDO, 'SALDO_REAL') AS tipo_saldo, INTEGRAR_PLUG4MARKET AS ativo, ATIVO_PAINEL AS ativo_painel
          FROM ${B('publico')}.${t.anuncio} WHERE ${t.coluna} = :id AND EMPRESA_ID IN (:empresas) ORDER BY ID`, { id: Number(id), empresas }, transaction);
    const ids = lista.map((a) => Number(a.id));
    const canais = ids.length ? await consultar(`SELECT c.ID AS id, c.ANUNCIO_ID AS anuncio, c.CANAL_VENDA_ID AS canal_id, IFNULL(c.TABELA_PRECO_ID, 0) AS tabela_preco_id,
            ${t.ml ? "TRIM(IFNULL(c.PLUG4MARKET_ANNOUNCEMENT_ID, ''))" : "''"} AS anuncio_ml,
            TRIM(v.DESCRICAO) AS canal_nome, v.CANAL_VENDA_ID AS canal_codigo, IFNULL(v.TIPO_LISTAGEM, 'NENHUM') AS tipo_listagem, IFNULL(v.ATIVO, 'S') AS canal_ativo
          FROM ${B('publico')}.${t.canais} c LEFT JOIN ${B('principal')}.canais_vendas_plug4market v ON v.ID = c.CANAL_VENDA_ID
         WHERE c.ANUNCIO_ID IN (:ids) ORDER BY c.ID`, { ids }, transaction) : [];
    const tabelas = await tabelasPreco([...lista.map((a) => a.tabela_preco_id), ...canais.map((c) => c.tabela_preco_id)], transaction);
    for (const a of lista) {
        const v = mapa.get(Number(a.empresa));
        if (!v) continue;
        v.anuncios.push({
            id: Number(a.id), sku: a.sku, descricao: a.descricao, tabela_preco_id: Number(a.tabela_preco_id) || 0,
            tabela_preco_nome: tabelas.get(Number(a.tabela_preco_id)) || '', prazo_adicional: Number(a.prazo_adicional) || 0,
            saldo_fixo: Number(a.saldo_fixo) || 0, tipo_saldo: TIPOS_SALDO.includes(a.tipo_saldo) ? a.tipo_saldo : 'SALDO_REAL',
            ativo: a.ativo === 'N' ? 'N' : 'S', ativo_painel: a.ativo_painel === 'N' ? 'N' : 'S',
            canais: canais.filter((c) => Number(c.anuncio) === Number(a.id)).map((c) => ({
                id: Number(c.id), canal_id: Number(c.canal_id), canal_nome: c.canal_nome || `Canal ${c.canal_id} (não encontrado)`,
                canal_codigo: Number(c.canal_codigo) || null, tipo_listagem: c.tipo_listagem, canal_ativo: c.canal_ativo,
                tabela_preco_id: Number(c.tabela_preco_id) || 0, tabela_preco_nome: tabelas.get(Number(c.tabela_preco_id)) || '', anuncio_ml: c.anuncio_ml || '',
            })),
        });
    }
    return mapa;
}

/** Fotos do produto ou padronizado: [{ codigo, seq, descricao, enviar }] (a grade não envia fotos, como no desktop). */
async function fotos(tipo, id, transaction = null) {
    const t = TIPOS[tipo];
    if (!t.fotos) return null;
    const linhas = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, TRIM(IFNULL(DESCRICAO, '')) AS descricao, IFNULL(PLUG4MARKET, 'N') AS enviar
          FROM ${B('publico')}.${t.fotos.tabela} WHERE ${t.fotos.coluna} = :id ORDER BY SEQ, CODIGO`, { id: Number(id) }, transaction);
    return linhas.map((l) => ({ codigo: Number(l.codigo), seq: Number(l.seq) || 0, descricao: l.descricao, enviar: l.enviar === 'S' ? 'S' : 'N' }));
}

/**
 * Valida o corpo do PUT (puro). corpo = { empresas: [{ empresa_id, anuncios: [{ id?, sku, descricao, tabela_preco_id,
 * prazo_adicional, saldo_fixo, tipo_saldo, ativo, ativo_painel, canais: [{ id?, canal_id, tabela_preco_id, anuncio_ml }] }] }],
 * fotos?: [{ codigo, enviar }] }. Devolve { empresas, fotos, erros }.
 */
function validar(tipo, corpo, empresasPermitidas) {
    const t = TIPOS[tipo];
    const erros = [];
    const lista = Array.isArray(corpo && corpo.empresas) ? corpo.empresas : null;
    if (!lista || !lista.length) return { empresas: [], fotos: [], erros: ['Informe as empresas (empresas: [{ empresa_id, anuncios }]).'] };
    const vistas = new Set();
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && (e.empresa_id ?? e.empresa));
        if (!Number.isInteger(empresa) || empresa <= 0) { erros.push('Empresa inválida na lista.'); continue; }
        if (vistas.has(empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        vistas.add(empresa);
        if (!empresasPermitidas.includes(empresa)) { erros.push(`Empresa ${empresa}: sem a integração MaestriaTech Marketplace ou não liberada para você.`); continue; }
        if (!Array.isArray(e.anuncios)) { erros.push(`Empresa ${empresa}: os anúncios devem vir numa lista.`); continue; }
        if (e.anuncios.length > MAX_ANUNCIOS) { erros.push(`Empresa ${empresa}: no máximo ${MAX_ANUNCIOS} anúncios.`); continue; }
        const anunciosOk = [];
        const skus = [];
        e.anuncios.forEach((a, i) => {
            const n = `Empresa ${empresa}, anúncio ${i + 1}`;
            const idAnuncio = a && a.id !== undefined && a.id !== null && a.id !== '' ? Number(a.id) : null;
            if (idAnuncio !== null && !(Number.isInteger(idAnuncio) && idAnuncio > 0)) erros.push(`${n}: identificação inválida.`);
            const sku = texto(a && a.sku);
            if (sku.length > TAMANHO_SKU) erros.push(`${n}: o código (SKU) passa de ${TAMANHO_SKU} caracteres.`);
            if (sku && /[\s"'\\/?#%]/.test(sku)) erros.push(`${n}: o código (SKU) ${sku} tem espaço ou caracteres que a MaestriaTech Marketplace não aceita (" ' \\ / ? # %).`);
            if (sku && skus.includes(sku.toLowerCase())) erros.push(`${n}: o código (SKU) ${sku} está repetido nesta empresa.`);
            if (sku) skus.push(sku.toLowerCase());
            const descricao = texto(a && a.descricao);
            if (descricao.length > TAMANHO_DESCRICAO) erros.push(`${n}: a descrição passa de ${TAMANHO_DESCRICAO} caracteres.`);
            const tabela = inteiro(a && a.tabela_preco_id);
            if (Number.isNaN(tabela) || (tabela !== null && tabela < 0)) erros.push(`${n}: tabela de preços inválida.`);
            const prazo = inteiro(a && a.prazo_adicional);
            if (Number.isNaN(prazo) || (prazo !== null && (prazo < 0 || prazo > PRAZO_MAXIMO))) erros.push(`${n}: o prazo adicional deve ser um número inteiro de 0 a ${PRAZO_MAXIMO} dias.`);
            const saldo = decimal(a && a.saldo_fixo);
            if (Number.isNaN(saldo) || (saldo !== null && (saldo < 0 || saldo > SALDO_MAXIMO))) erros.push(`${n}: o saldo deve ser um número de 0 a ${SALDO_MAXIMO}.`);
            const tipoSaldo = texto(a && a.tipo_saldo).toUpperCase() || 'SALDO_REAL';
            if (!TIPOS_SALDO.includes(tipoSaldo)) erros.push(`${n}: tipo de saldo inválido.`);
            if (tipoSaldo === 'RESERVA_PERCENTUAL' && saldo !== null && saldo > 100) erros.push(`${n}: no saldo reserva (%) o percentual vai de 0 a 100.`);
            const ativo = texto(a && a.ativo).toUpperCase() || 'S';
            const painel = texto(a && a.ativo_painel).toUpperCase() || 'S';
            if (!['S', 'N'].includes(ativo) || !['S', 'N'].includes(painel)) erros.push(`${n}: informe Ativo e Ativo no painel (S ou N).`);
            const canais = [];
            if (a && a.canais !== undefined && !Array.isArray(a.canais)) erros.push(`${n}: os canais devem vir numa lista.`);
            const lc = Array.isArray(a && a.canais) ? a.canais : [];
            if (lc.length > MAX_CANAIS) erros.push(`${n}: no máximo ${MAX_CANAIS} canais.`);
            lc.forEach((c, j) => {
                const nc = `${n}, canal ${j + 1}`;
                const idCanal = c && c.id !== undefined && c.id !== null && c.id !== '' ? Number(c.id) : null;
                if (idCanal !== null && !(Number.isInteger(idCanal) && idCanal > 0)) erros.push(`${nc}: identificação inválida.`);
                const canal = inteiro(c && c.canal_id);
                if (!(canal > 0)) erros.push(`${nc}: o canal de venda é obrigatório.`);
                else if (canais.some((x) => x.canal_id === canal)) erros.push(`${nc}: canal repetido neste anúncio.`);
                const tc = inteiro(c && c.tabela_preco_id);
                if (!(tc > 0)) erros.push(`${nc}: a tabela de preços é obrigatória.`);
                const ml = t.ml ? texto(c && c.anuncio_ml) : '';
                if (ml.length > TAMANHO_ANUNCIO_ML) erros.push(`${nc}: o código do anúncio no Mercado Livre passa de ${TAMANHO_ANUNCIO_ML} caracteres.`);
                canais.push({ id: idCanal, canal_id: canal > 0 ? canal : 0, tabela_preco_id: tc > 0 ? tc : 0, anuncio_ml: ml });
            });
            anunciosOk.push({
                id: idAnuncio, sku, descricao, tabela_preco_id: tabela > 0 ? tabela : 0, prazo_adicional: prazo > 0 ? prazo : 0,
                saldo_fixo: saldo > 0 ? saldo : 0, tipo_saldo: TIPOS_SALDO.includes(tipoSaldo) ? tipoSaldo : 'SALDO_REAL',
                ativo: ativo === 'N' ? 'N' : 'S', ativo_painel: painel === 'N' ? 'N' : 'S', canais,
            });
        });
        empresas.push({ empresa, anuncios: anunciosOk });
    }
    const fotosOk = [];
    if (corpo.fotos !== undefined) {
        if (!t.fotos) erros.push(`As fotos d${tipo === 'grade' ? 'a grade' : 'o ' + tipo} não são enviadas à MaestriaTech Marketplace.`);
        else if (!Array.isArray(corpo.fotos)) erros.push('As fotos devem vir numa lista.');
        else {
            for (const f of corpo.fotos) {
                const codigo = Number(f && f.codigo);
                const enviar = texto(f && f.enviar).toUpperCase();
                if (!(Number.isInteger(codigo) && codigo > 0) || !['S', 'N'].includes(enviar)) { erros.push('Foto inválida na lista.'); continue; }
                fotosOk.push({ codigo, enviar });
            }
        }
    }
    return { empresas, fotos: fotosOk, erros };
}

/** Confere no banco: anúncios e canais do próprio registro, canais e tabelas existentes, fotos do registro. Devolve a lista de erros. */
async function conferirCodigos(tipo, id, empresas, fotosEnviadas, transaction = null) {
    const t = TIPOS[tipo];
    const erros = [];
    const idsAnuncio = empresas.flatMap((e) => e.anuncios.map((a) => a.id).filter(Boolean));
    if (idsAnuncio.length) {
        const meus = await consultar(`SELECT ID AS id, EMPRESA_ID AS empresa FROM ${B('publico')}.${t.anuncio} WHERE ID IN (:ids) AND ${t.coluna} = :id`, { ids: idsAnuncio, id: Number(id) }, transaction);
        for (const e of empresas) {
            for (const a of e.anuncios.filter((x) => x.id)) {
                if (!meus.some((m) => Number(m.id) === a.id && Number(m.empresa) === e.empresa)) erros.push(`Empresa ${e.empresa}: o anúncio ${a.sku || a.id} não é deste registro nesta empresa (recarregue a tela).`);
            }
        }
    }
    const idsCanalLinha = empresas.flatMap((e) => e.anuncios.flatMap((a) => a.canais.filter((c) => c.id).map((c) => ({ ...c, anuncio: a.id }))));
    if (idsCanalLinha.length) {
        const linhas = await consultar(`SELECT ID AS id, ANUNCIO_ID AS anuncio FROM ${B('publico')}.${t.canais} WHERE ID IN (:ids)`, { ids: idsCanalLinha.map((c) => c.id) }, transaction);
        for (const c of idsCanalLinha) {
            if (!linhas.some((l) => Number(l.id) === c.id && Number(l.anuncio) === Number(c.anuncio))) erros.push(`O canal ${c.canal_id} informado não pertence ao anúncio (recarregue a tela).`);
        }
    }
    const canais = [...new Set(empresas.flatMap((e) => e.anuncios.flatMap((a) => a.canais.map((c) => c.canal_id))).filter((x) => x > 0))];
    if (canais.length) {
        const existentes = new Set((await consultar(`SELECT ID AS id FROM ${B('principal')}.canais_vendas_plug4market WHERE ID IN (:canais)`, { canais }, transaction)).map((l) => Number(l.id)));
        canais.filter((c) => !existentes.has(c)).forEach((c) => erros.push(`O canal de venda ${c} não existe (Vendas > Integração MaestriaTech Marketplace > Canais Vendas).`));
    }
    const tabelas = [...new Set(empresas.flatMap((e) => e.anuncios.flatMap((a) => [a.tabela_preco_id, ...a.canais.map((c) => c.tabela_preco_id)])).filter((x) => x > 0))];
    if (tabelas.length) {
        const existentes = await tabelasPreco(tabelas, transaction);
        tabelas.filter((c) => !existentes.has(c)).forEach((c) => erros.push(`A tabela de preços ${c} não existe.`));
    }
    if (fotosEnviadas.length && t.fotos) {
        const minhas = new Set((await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.${t.fotos.tabela} WHERE ${t.fotos.coluna} = :id`, { id: Number(id) }, transaction)).map((l) => Number(l.codigo)));
        fotosEnviadas.filter((f) => !minhas.has(f.codigo)).forEach((f) => erros.push(`A foto ${f.codigo} não é deste registro (recarregue a tela).`));
    }
    return erros;
}

/**
 * SKUs já usados por OUTRO registro na mesma empresa: no mesmo tipo e, entre produto e padronizado, no outro.
 * [{ empresa, sku, tipo, registro, descricao }].
 */
async function skusEmUso(tipo, id, empresas, transaction = null) {
    const usados = [];
    const alvos = tipo === 'grade' ? ['grade'] : ['produto', 'padronizado'];
    for (const e of empresas) {
        const skus = e.anuncios.map((a) => a.sku).filter(Boolean);
        if (!skus.length) continue;
        for (const outro of alvos) {
            const o = TIPOS[outro];
            const linhas = await consultar(`SELECT a.${o.coluna} AS registro, TRIM(a.PLUG4MARKET_ID) AS sku, TRIM(r.DESCRICAO) AS descricao
                  FROM ${B('publico')}.${o.anuncio} a LEFT JOIN ${B('publico')}.${o.origem} r ON r.CODIGO = a.${o.coluna}
                 WHERE a.EMPRESA_ID = :empresa AND TRIM(a.PLUG4MARKET_ID) IN (:skus)${outro === tipo ? ` AND a.${o.coluna} <> :id` : ''}`,
            { empresa: e.empresa, skus, id: Number(id) }, transaction);
            linhas.forEach((l) => usados.push({ empresa: e.empresa, sku: l.sku, tipo: outro, registro: Number(l.registro), descricao: l.descricao || '' }));
        }
    }
    return usados;
}

/** Grava as empresas validadas na transação recebida: anúncios pelo ID, canais pela diferença, fotos marcadas. */
async function gravar(tipo, id, empresas, fotosEnviadas, transaction) {
    const t = TIPOS[tipo];
    const P = B('publico');
    for (const e of empresas) {
        const repl = { id: Number(id), empresa: e.empresa };
        const [filial] = await consultar(`SELECT ID AS linha FROM ${P}.${t.filial} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa LIMIT 1`, repl, transaction);
        if (!filial) await executar(`INSERT INTO ${P}.${t.filial} (${t.coluna}, EMPRESA_ID) VALUES (:id, :empresa)`, repl, transaction);
        const atuais = (await consultar(`SELECT ID AS id FROM ${P}.${t.anuncio} WHERE ${t.coluna} = :id AND EMPRESA_ID = :empresa`, repl, transaction)).map((l) => Number(l.id));
        const mantidos = e.anuncios.map((a) => a.id).filter(Boolean);
        const remover = atuais.filter((x) => !mantidos.includes(x));
        // os canais do anúncio removido saem pela chave estrangeira com cascata; apagados também aqui para bases sem ela
        if (remover.length) {
            await executar(`DELETE FROM ${P}.${t.canais} WHERE ANUNCIO_ID IN (:remover)`, { remover }, transaction);
            await executar(`DELETE FROM ${P}.${t.anuncio} WHERE ID IN (:remover)`, { remover }, transaction);
        }
        for (const a of e.anuncios) {
            const valores = {
                ...repl, sku: a.sku || null, descricao: a.descricao, tabela: a.tabela_preco_id || null, prazo: a.prazo_adicional,
                saldo: a.saldo_fixo, tipoSaldo: a.tipo_saldo, ativo: a.ativo, painel: a.ativo_painel,
            };
            let anuncioId = a.id;
            if (anuncioId) {
                await executar(`UPDATE ${P}.${t.anuncio} SET PLUG4MARKET_ID = :sku, DESCRICAO = :descricao, TABELA_PRECO_ID = :tabela, PRAZO_ADICIONAL = :prazo,
                        SALDO_FIXO = :saldo, TIPO_SALDO = :tipoSaldo, INTEGRAR_PLUG4MARKET = :ativo, ATIVO_PAINEL = :painel WHERE ID = :anuncioId`, { ...valores, anuncioId }, transaction);
            } else {
                const [novo] = await executar(`INSERT INTO ${P}.${t.anuncio} (${t.coluna}, EMPRESA_ID, PLUG4MARKET_ID, DESCRICAO, TABELA_PRECO_ID, PRAZO_ADICIONAL, SALDO_FIXO, TIPO_SALDO,
                        INTEGRAR_PLUG4MARKET, ATIVO_PAINEL) VALUES (:id, :empresa, :sku, :descricao, :tabela, :prazo, :saldo, :tipoSaldo, :ativo, :painel)`, valores, transaction);
                anuncioId = Number(novo);
            }
            const canaisAtuais = (await consultar(`SELECT ID AS id FROM ${P}.${t.canais} WHERE ANUNCIO_ID = :anuncioId`, { anuncioId }, transaction)).map((l) => Number(l.id));
            const canaisMantidos = a.canais.map((c) => c.id).filter(Boolean);
            const sair = canaisAtuais.filter((x) => !canaisMantidos.includes(x));
            if (sair.length) await executar(`DELETE FROM ${P}.${t.canais} WHERE ID IN (:sair)`, { sair }, transaction);
            for (const c of a.canais) {
                const cv = { anuncioId, canal: c.canal_id, tabela: c.tabela_preco_id, ml: c.anuncio_ml || null, linha: c.id };
                if (c.id) {
                    await executar(`UPDATE ${P}.${t.canais} SET CANAL_VENDA_ID = :canal, TABELA_PRECO_ID = :tabela${t.ml ? ', PLUG4MARKET_ANNOUNCEMENT_ID = :ml' : ''} WHERE ID = :linha`, cv, transaction);
                } else {
                    await executar(`INSERT INTO ${P}.${t.canais} (ANUNCIO_ID, CANAL_VENDA_ID, TABELA_PRECO_ID${t.ml ? ', PLUG4MARKET_ANNOUNCEMENT_ID' : ''})
                            VALUES (:anuncioId, :canal, :tabela${t.ml ? ', :ml' : ''})`, cv, transaction);
                }
            }
        }
    }
    if (t.fotos) {
        for (const f of fotosEnviadas) {
            await executar(`UPDATE ${P}.${t.fotos.tabela} SET PLUG4MARKET = :enviar WHERE CODIGO = :codigo AND ${t.fotos.coluna} = :id`, { enviar: f.enviar, codigo: f.codigo, id: Number(id) }, transaction);
        }
    }
}

/** Objeto plano para a auditoria (um resumo por anúncio) e os rótulos. */
function paraLog(mapa, nomes, listaFotos = null) {
    const valores = {};
    const rotulos = {};
    for (const [empresa, v] of mapa) {
        const n = nomes.get(empresa) || `Empresa ${empresa}`;
        const resumo = v.anuncios.map((a) => {
            const canais = a.canais.map((c) => `${c.canal_nome} (tabela ${c.tabela_preco_id}${c.anuncio_ml ? `, anúncio ${c.anuncio_ml}` : ''})`).join('; ');
            return `${a.sku || '(SKU a gerar)'}: ${a.descricao || '-'}, tabela ${a.tabela_preco_id || 'padrão'}, prazo ${a.prazo_adicional}, ${NOMES_SALDO[a.tipo_saldo]} ${a.saldo_fixo}, `
                + `ativo ${a.ativo === 'S' ? 'sim' : 'não'}, no painel ${a.ativo_painel === 'S' ? 'sim' : 'não'}${canais ? ` — canais: ${canais}` : ''}`;
        }).join(' | ');
        valores[`e${empresa}_anuncios`] = resumo;
        rotulos[`e${empresa}_anuncios`] = `MaestriaTech Marketplace (${n}): anúncios`;
    }
    if (listaFotos) {
        valores.fotos_p4m = listaFotos.filter((f) => f.enviar === 'S').map((f) => f.descricao || `foto ${f.seq}`).join(', ');
        rotulos.fotos_p4m = 'MaestriaTech Marketplace: fotos enviadas';
    }
    return { valores, rotulos };
}

/** SKU sugerido para um anúncio novo, pela regra do parâmetro SKU do produto (só sugestão: vazio = a integração gera). */
async function skuSugerido(tipo, reg, skuProduto, transaction = null) {
    const t = TIPOS[tipo];
    const campo = { CODIGO: 'CODIGO', IDENTIFICACAO_1: 'NUM_ORIGINAL' }[skuProduto] || 'OUTRO_COD';
    const [l] = await consultar(`SELECT TRIM(IFNULL(${campo}, '')) AS v FROM ${B('publico')}.${t.origem} WHERE CODIGO = :id`, { id: Number(reg.codigo) }, transaction);
    const base = l ? String(l.v) : '';
    return base ? `${tipo === 'padronizado' ? 'p' : ''}${base}` : '';
}

module.exports = {
    TIPOS, ARTIGO, TIPOS_SALDO, NOMES_SALDO, TAMANHO_SKU, MAX_ANUNCIOS, PRAZO_MAXIMO,
    registro, empresasDaIntegracao, canaisPadrao, canaisCadastrados, tabelasPreco, anuncios, fotos, validar, conferirCodigos, skusEmUso, gravar, paraLog, skuSugerido,
};
