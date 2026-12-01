const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de aplicação de CFOP (SAX desktop: VENDAS/CadRegraCFOP.pas, permissão 036). Funções puras: conferência e
 * normalização do que a tela manda, o CFOP de 4 dígitos que a regra gera e as prioridades. Quem lê e grava é
 * consulta.js / gravacao.js; o cálculo que usa as regras fica em services/fiscal/tributacao/regras/cfop.js.
 *
 * A regra dá o sufixo de 3 dígitos do CFOP; o 1º dígito vem do sentido (entrada/saída) e do domínio da operação. A
 * transação (principal.transacoes, CFOP01..CFOP08) lista as regras candidatas, e o cálculo escolhe a que se aplica às
 * condições da operação (ST, domínio, tipos de empresa, contribuinte, SUFRAMA) e ao item: produtos (geral,
 * condicional ou específica) e serviços (geral ou específica). Itens das listas em itens_regra_cfop: PROD_SERV "P"
 * (produto, classificação fiscal ou grupo, conforme SUBAPLIC_PROD) e "S" (serviço ou grupo de serviço).
 */

const TAMANHO_DESCRICAO = 350; // VARCHAR(350)
const TAMANHO_APLICACAO = 65000; // TEXT
const MAX_ITENS = 5000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
const chaves = (mapa) => Object.keys(mapa);

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Códigos de uma lista sem repetir (código > 0). */
function codigosDaLista(brutos) {
	const vistos = new Set();
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const codigo = inteiro(typeof x === 'object' && x !== null ? x.codigo : x);
		if (codigo) vistos.add(codigo);
	}
	return [...vistos];
}

/** CFOP da regra: os 3 últimos dígitos ("102"); aceita "5.102"/"5102" e fica com o sufixo. '' quando inválido. */
function sufixoCfop(v) {
	const s = texto(v).replace(/\D/g, '');
	if (!s || s.length > 4) return '';
	const sufixo = s.slice(-3).padStart(3, '0');
	return Number(sufixo) > 0 ? sufixo : '';
}

/** CFOPs que a regra gera, pelo domínio: [{ dominio, cfop: '5.102' }]. Puro. */
function cfopsGerados(entSai, dominio, sufixo) {
	const digitos = t.PRIMEIRO_DIGITO[entSai];
	if (!digitos || !sufixo) return [];
	const doms = dominio && dominio !== '*' ? [dominio] : ['E', 'I', 'N'];
	return doms.map((d) => ({ dominio: d, cfop: `${digitos[d]}.${sufixo}` }));
}

/** Produtos: aplicação, lista da específica e as condições da condicional. */
function produtos(d, p) {
	const prod = d.produtos || {};
	const tipo = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	// Fora da específica o desktop grava a lista "Produtos" (ComboBox2.ItemIndex := 2)
	const lista = tipo === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'P';
	const itens = tipo === 'E' ? codigosDaLista(prod.itens) : [];
	if (tipo === 'E' && !itens.length) p.push(`Produtos: inclua ao menos um item em ${t.LISTAS_PRODUTO[lista].toLowerCase()} (aplicação específica).`);
	const cond = prod.condicional || {};
	const condicional = tipo === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	const colunas = {
		APLIC_PROD: tipo, SUBAPLIC_PROD: lista,
		GRUPO: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO: condicional ? inteiro(cond.subgrupo) : 0, MARCA: condicional ? inteiro(cond.marca) : 0,
		CLASS_FISCAL: condicional ? inteiro(cond.classificacao_fiscal) : 0, FORNECEDOR: condicional ? inteiro(cond.fornecedor) : 0,
		TIPO_PROD: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
	};
	if (condicional && colunas.TIPO_PROD === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) p.push('Produtos (condicional): escolha o grupo do subgrupo.');
	return { colunas, itens: itens.map((codigo) => ({ tipo: 'P', codigo })) };
}

/** Serviços: aplicação e a lista da específica. */
function servicos(d, p) {
	const serv = d.servicos || {};
	const tipo = umDe(serv.tipo, chaves(t.APLICACOES_SERVICO), 'N', 'Aplicação nos serviços', p);
	// Fora da específica o desktop grava a lista "Serviços" (ComboBox11.ItemIndex := 1)
	const lista = tipo === 'E' ? umDe(serv.lista, chaves(t.LISTAS_SERVICO), 'S', 'Lista de serviços', p) : 'S';
	const itens = tipo === 'E' ? codigosDaLista(serv.itens) : [];
	if (tipo === 'E' && !itens.length) p.push(`Serviços: inclua ao menos um item em ${t.LISTAS_SERVICO[lista].toLowerCase()} (aplicação específica).`);
	return { colunas: { APLIC_SERV: tipo, SUBAPLIC_SERV: lista }, itens: itens.map((codigo) => ({ tipo: 'S', codigo })) };
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_cfop, sem CODIGO), itens: [{ tipo: 'P'|'S', codigo }] }.
 */
function normalizar(d) {
	const p = [];
	const cfop = sufixoCfop(d.cfop);
	if (!cfop) p.push('Informe o CFOP: os 3 dígitos depois do primeiro (ex.: 102 para 5.102), de 001 a 999.');
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const aplicacao = texto(d.aplicacao);
	if (aplicacao.length > TAMANHO_APLICACAO) p.push(`A aplicação vai até ${TAMANHO_APLICACAO.toLocaleString('pt-BR')} caracteres.`);
	const op = d.operacao || {};
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const entSai = umDe(d.ent_sai, chaves(t.ENT_SAI), '', 'Entrada/saída', p);
	if (!entSai) p.push('Escolha se a regra é de entrada ou de saída.');
	const prod = produtos(d, p);
	const serv = servicos(d, p);
	const colunas = {
		CFOP: cfop || '000', DESCRICAO: descricao, APLICACAO: aplicacao || null, ENT_SAI: entSai || 'E',
		SUBST_TRIBUT: umDe(op.substituicao, chaves(t.SIM_NAO), '*', 'Substituição tributária', p),
		DOMINIO: umDe(op.dominio, chaves(t.DOMINIOS), '*', 'Domínio', p),
		ATIV_EMIT: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		ATIV_DEST: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
		CONTRIB: umDe(dest.contribuinte, chaves(t.SIM_NAO), '*', 'Contribuinte', p),
		SUFR_DEST: umDe(dest.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do destinatário', p),
		...prod.colunas, ...serv.colunas,
		CONSID_INVENT: sn(d.inventario ?? 'S'), ATIVO: sn(d.ativo ?? 'S'),
	};
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens: [...prod.itens, ...serv.itens] };
}

/**
 * Regra repetida: como no desktop, só uma regra por CFOP e sentido (o CFOP identifica a regra na transação e na nota).
 * `a`/`o` = colunas (CFOP, ENT_SAI). Puro.
 */
const mesmoCfop = (a, o) => texto(a.CFOP) === texto(o.CFOP) && texto(a.ENT_SAI) === texto(o.ENT_SAI);

/** Prioridades da grid do desktop: produtos 1 específica, 2 condicional, 3 geral, 4 não se aplica; serviços 1, 2, 3. */
const prioridadeProduto = (c) => ({ E: 1, C: 2, G: 3 }[c.APLIC_PROD] || 4);
const prioridadeServico = (c) => ({ E: 1, G: 2 }[c.APLIC_SERV] || 3);

module.exports = { SEM_TIPOS, TAMANHO_DESCRICAO, erro, inteiro, texto, sufixoCfop, cfopsGerados, normalizar, mesmoCfop, prioridadeProduto, prioridadeServico };
