const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const configuracao = require('./configuracao');
const calculo = require('./calculo');
const http = require('./cliente_http');

/*
 * Datafrete — cotação de frete de um pedido (TIntegracaoDatafrete.calcularFrete do desktop).
 *
 *   await cotacao.cotar({ empresa, empresaEscolhida, cliente, itens, volumes, valorVolumes })
 *     itens:   [{ produto_id, quantidade, valor }]             produtos do pedido (valor = preço unitário)
 *     volumes: [{ peso, largura, altura, comprimento }]         ou os volumes da cotação de volumes (valorVolumes = total dos produtos)
 *   → { id_cotacao, empresa: { codigo, nome, cep }, aviso, opcoes: [{ ..., transportadora: { codigo, nome } | null }], resposta_json }
 *
 * Empresa de origem (como o desktop): só uma empresa com a integração ligada → ela; senão a empresa do pedido, se
 * estiver ligada; senão o usuário escolhe (ErroCotacao 409 com `empresas`). Calculada por outra empresa, `aviso` diz qual.
 * Transportadora: o fornecedor com o "Código no Datafrete" (cad_forn.DATAFRETE_ID) igual ao cod_tabela da opção;
 * havendo mais de um, o ativo e de atividade "prestadora de serviços" (P) primeiro.
 */

class ErroCotacao extends Error {
    constructor(status, mensagem, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const P = () => bancoEmpresa.prefixo();
const sel = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

async function empresas(codigos) {
    if (!codigos.length) return [];
    return sel(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome, CEP cep, CNPJ cnpj
                  FROM ${P()}_principal.empresas WHERE FILIAL IN (:codigos) ORDER BY FILIAL`, { codigos });
}

/** Escolhe a configuração da empresa de origem ou lança 409 com a lista para o usuário escolher. */
async function escolherConfiguracao(empresaPedido, empresaEscolhida) {
    const ativas = await configuracao.ativas();
    if (!ativas.length) {
        throw new ErroCotacao(409, 'A cotação de fretes Datafrete não está ligada em nenhuma empresa (Parâmetros e Configurações > Integrações > Datafrete).', { codigo: 'desligada' });
    }
    const achar = (id) => ativas.find((c) => c.empresaId === Number(id));
    const conf = (empresaEscolhida && achar(empresaEscolhida)) || (ativas.length === 1 ? ativas[0] : achar(empresaPedido));
    if (conf) return conf;
    const lista = await empresas(ativas.map((c) => c.empresaId));
    throw new ErroCotacao(409, 'Escolha a empresa de onde sai a mercadoria para calcular o frete.', { codigo: 'escolher_empresa', empresas: lista });
}

async function cliente(codigo) {
    const [c] = await sel(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(APELIDO), ''), NOME)) nome, CEP cep, CPF documento
                             FROM ${P()}_publico.cad_clie WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
    return c || null;
}

/** Produtos com peso, volumes, códigos e as três características de medida da integração. */
async function produtos(ids, conf) {
    if (!ids.length) return new Map();
    const carac = (id, apelido) => (id
        ? `(SELECT cp.VALOR FROM ${P()}_publico.carac_prod cp WHERE cp.PRODUTO = p.CODIGO AND cp.CARAC = ${Number(id)} ORDER BY cp.CODIGO LIMIT 1) ${apelido}`
        : `NULL ${apelido}`);
    const linhas = await sel(`
        SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.peso, p.VOLUMES volumes, p.NUM_ORIGINAL num_original, p.OUTRO_COD outro_cod,
               ${carac(conf.larguraId, 'largura')}, ${carac(conf.alturaId, 'altura')}, ${carac(conf.comprimentoId, 'comprimento')}
          FROM ${P()}_publico.cad_prod p WHERE p.CODIGO IN (:ids)
    `, { ids });
    return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

async function pesoEmGramas() {
    const [p] = await sel(`SELECT DEFINICAO_KILO_GRAMA d FROM ${P()}_principal.parametros LIMIT 1`).catch(() => [null]);
    return !!p && Number(p.d) === 2;
}

/** cod_tabela da Datafrete → { codigo, nome } do fornecedor (transportadora) no SAX. */
async function transportadoras(codTabelas) {
    const ids = [...new Set(codTabelas.map((c) => Number(c)).filter((n) => n > 0))];
    if (!ids.length) return new Map();
    const linhas = await sel(`
        SELECT DATAFRETE_ID id, CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
          FROM ${P()}_publico.cad_forn WHERE DATAFRETE_ID IN (:ids)
         ORDER BY ATIVO = 'S' DESC, ATIV_EMPR = 'P' DESC, CODIGO
    `, { ids });
    const mapa = new Map();
    for (const l of linhas) if (!mapa.has(Number(l.id))) mapa.set(Number(l.id), { codigo: Number(l.codigo), nome: l.nome });
    return mapa;
}

/** Monta os itens e devolve { itens, problemas } (problemas: uma linha por item com o que falta). */
async function montarItens({ itens, volumes, valorVolumes }, conf) {
    const problemas = [];
    const prontos = [];
    if (Array.isArray(volumes) && volumes.length) {
        const valorPorVolume = (Number(valorVolumes) || 0) / volumes.length;
        volumes.forEach((v, i) => {
            const item = calculo.itemVolume(v, i, valorPorVolume, conf);
            const faltam = calculo.problemasDoItem(item);
            if (faltam.length) problemas.push(`Volume ${i + 1}: ${faltam.join(', ')} deve(m) ser maior(es) que zero`);
            prontos.push(item);
        });
        return { itens: prontos, problemas };
    }
    const lista = (Array.isArray(itens) ? itens : []).filter((i) => Number(i && i.produto_id) > 0);
    if (!lista.length) throw new ErroCotacao(422, 'Para cotar o frete na Datafrete, informe ao menos um produto.', { campos: ['Informe ao menos um produto'] });
    const mapa = await produtos([...new Set(lista.map((i) => Number(i.produto_id)))], conf);
    const gramas = await pesoEmGramas();
    lista.forEach((i, n) => {
        const p = mapa.get(Number(i.produto_id));
        if (!p) { problemas.push(`Item ${n + 1}: produto ${i.produto_id} não encontrado`); return; }
        const item = calculo.itemProduto(p, { quantidade: i.quantidade, valor: i.valor }, conf, { pesoEmGramas: gramas });
        const faltam = calculo.problemasDoItem(item);
        if (faltam.length) problemas.push(`Item ${n + 1} (${p.codigo} - ${texto(p.descricao)}): ${faltam.join(', ')} deve(m) ser maior(es) que zero`);
        prontos.push(item);
    });
    return { itens: prontos, problemas };
}

async function cotar(dados, { http: cliente_http = http, hoje = new Date() } = {}) {
    const conf = await escolherConfiguracao(dados.empresa, dados.empresaEscolhida);
    if (!conf.url || !conf.token) {
        throw new ErroCotacao(409, `A integração Datafrete da empresa ${conf.empresaId} está sem URL ou token (Parâmetros e Configurações > Integrações > Datafrete).`, { codigo: 'incompleta' });
    }
    if (!(Number(dados.cliente) > 0)) throw new ErroCotacao(422, 'Para cotar o frete na Datafrete, informe o cliente.', { campos: ['Informe o cliente'] });
    const destino = await cliente(dados.cliente);
    if (!destino) throw new ErroCotacao(422, 'Cliente não encontrado.', { campos: ['Cliente não encontrado'] });
    if (digitos(destino.cep).length !== 8 || !/[1-9]/.test(digitos(destino.cep))) {
        throw new ErroCotacao(422, `O cliente ${destino.codigo} - ${destino.nome} está sem CEP. Informe o CEP no cadastro do cliente para cotar o frete.`, { campos: ['Cliente sem CEP'] });
    }
    const [origem] = await empresas([conf.empresaId]);
    if (!origem || !/[1-9]/.test(digitos(origem.cep))) {
        throw new ErroCotacao(422, `A empresa ${conf.empresaId} está sem CEP no cadastro: ele é o CEP de origem do frete.`, { campos: ['Empresa sem CEP'] });
    }

    const { itens, problemas } = await montarItens(dados, conf);
    if (problemas.length) {
        throw new ErroCotacao(422, `Não é possível calcular o frete. Confira no cadastro dos produtos (peso, volumes e as características de medida da integração): ${problemas.join('; ')}.`, { campos: problemas });
    }

    const corpo = calculo.montarCorpo({
        token: conf.token, cepOrigem: origem.cep, cepDestino: destino.cep, documentoEmpresa: origem.cnpj,
        documentoDestinatario: destino.documento, ordem: conf.ordem, itens,
    });
    let resposta;
    try {
        resposta = await cliente_http.calcular(conf, corpo);
    } catch (e) {
        if (e instanceof http.ErroDatafrete) throw new ErroCotacao(e.status === 503 ? 503 : 502, e.message, { codigo: e.codigo });
        throw e;
    }
    let lido;
    try {
        lido = calculo.lerResposta(resposta.json, hoje);
    } catch (e) {
        throw new ErroCotacao(502, http.mascarar(e.message, conf.token), { codigo: 'resposta' });
    }
    if (!lido.opcoes.length) {
        throw new ErroCotacao(404, 'Nenhuma transportadora atende este destino com estes produtos (a Datafrete não devolveu opções de frete).', { codigo: 'sem_opcoes' });
    }
    const mapa = await transportadoras(lido.opcoes.map((o) => o.cod_tabela));
    const opcoes = lido.opcoes.map((o) => ({ ...o, transportadora: mapa.get(Number(o.cod_tabela)) || null }));
    return {
        id_cotacao: lido.id_cotacao,
        empresa: { codigo: origem.codigo, nome: origem.nome, cep: origem.cep },
        aviso: Number(dados.empresa) && Number(dados.empresa) !== origem.codigo ? `Calculado a partir da empresa ${origem.codigo} - ${origem.nome} (CEP ${origem.cep}).` : null,
        ordem: conf.ordem,
        opcoes,
        requisicao_json: JSON.stringify({ ...corpo, token: '***' }),
        resposta_json: conf.token ? resposta.bruto.split(conf.token).join('***') : resposta.bruto,
    };
}

module.exports = { ErroCotacao, escolherConfiguracao, montarItens, transportadoras, cotar };
