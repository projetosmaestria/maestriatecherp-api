/*
 * Campos que a carta de correção do CT-e pode corrigir: os mesmos do SAX desktop (cte_tag_grupos e cte_tag_grupos_campos),
 * com o nome para o usuário. Lista fixa, porque é a do leiaute (o cadastro do desktop tem natOP, que a SEFAZ conhece como
 * natOp) e nem todo banco tem as tabelas preenchidas.
 *
 * Também lê do XML do CT-e e da carta anterior o que a tela mostra.
 */
const PARTE = {
	xNome: 'Nome / razão social', xLgr: 'Endereço', nro: 'Número', xCpl: 'Complemento', xBairro: 'Bairro',
	cMun: 'Código IBGE do município', xMun: 'Município', UF: 'UF',
};
const GRUPOS = {
	ide: {
		nome: 'Identificação do CT-e',
		campos: {
			CFOP: 'CFOP', natOp: 'Natureza da operação', tpCTe: 'Tipo do CT-e', procEmi: 'Processo de emissão', verProc: 'Versão do programa emissor',
			cMunEnv: 'Código IBGE do município de envio', xMunEnv: 'Município de envio', UFEnv: 'UF de envio', tpServ: 'Tipo de serviço',
			cMunIni: 'Código IBGE do município de início', xMunIni: 'Município de início', UFIni: 'UF de início',
			cMunFim: 'Código IBGE do município de término', xMunFim: 'Município de término', UFFim: 'UF de término',
		},
	},
	emit: { nome: 'Emitente', campos: PARTE },
	rem: { nome: 'Remetente', campos: PARTE },
	dest: { nome: 'Destinatário', campos: PARTE },
};
const LIMITES = { cartas: 20, valor: 500, justificativa: { minimo: 15, maximo: 255 } };

const limpo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const semEntidades = (v) => String(v ?? '').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => {
	if (e[0] !== '#') return ENTIDADES[e.toLowerCase()] || m;
	const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
	return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

/** Conteúdo (com as tags de dentro) do primeiro elemento `tag`, sem diferenciar maiúsculas. */
function elemento(xml, tag) {
	const m = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i').exec(String(xml || ''));
	return m ? m[1] : '';
}
const valor = (xml, tag) => { const v = elemento(xml, tag); return v.includes('<') ? '' : limpo(semEntidades(v)); };

/** Grupos e campos com o valor que está no XML do CT-e (`atual` vazio quando o CT-e não tem o campo). */
function catalogo(xmlCte) {
	return Object.entries(GRUPOS).map(([grupo, g]) => {
		const trecho = elemento(xmlCte, grupo);
		return { grupo, nome: g.nome, campos: Object.entries(g.campos).map(([campo, nome]) => ({ campo, nome, atual: valor(trecho, campo) })) };
	});
}

/** Tag oficial do grupo e do campo (aceita a grafia do desktop) ou null. */
function encontrar(grupo, campo) {
	const g = Object.keys(GRUPOS).find((x) => x.toLowerCase() === limpo(grupo).toLowerCase());
	const c = g && Object.keys(GRUPOS[g].campos).find((x) => x.toLowerCase() === limpo(campo).toLowerCase());
	return c ? { grupo: g, campo: c, nome: `${GRUPOS[g].nome}: ${GRUPOS[g].campos[c]}` } : null;
}

/** Dados da carta guardada em xml_cte.XML_CARTA (do SAX Web ou do desktop), ou null. */
function lerCarta(xml) {
	const evento = elemento(xml, 'evCCeCTe');
	if (!evento) return null;
	const correcoes = [...evento.matchAll(/<(?:\w+:)?infCorrecao(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?infCorrecao>/gi)].map(([, c]) => ({
		grupo: valor(c, 'grupoAlterado'), campo: valor(c, 'campoAlterado'), valor: valor(c, 'valorAlterado'),
	})).map((c) => ({ ...c, ...(encontrar(c.grupo, c.campo) || {}) }));
	return { sequencia: Math.trunc(Number(valor(xml, 'nSeqEvento'))) || 0, correcoes };
}

/** O que o conteúdo de alguns campos precisa ter. */
function erroDoValor(campo, v) {
	if (/^cMun/.test(campo) && !/^\d{7}$/.test(v)) return 'informe o código IBGE com 7 dígitos';
	if (/^UF/.test(campo) && !/^[A-Z]{2}$/.test(v)) return 'informe a sigla da UF, com 2 letras maiúsculas';
	if (campo === 'CFOP' && !/^\d{4}$/.test(v)) return 'informe o CFOP com 4 dígitos, sem ponto';
	return '';
}

/** Confere as correções pedidas. Devolve { correcoes, erros }. */
function conferir(pedidas, xmlCte) {
	const erros = [];
	const correcoes = [];
	const atuais = new Map(catalogo(xmlCte).flatMap((g) => g.campos.map((c) => [`${g.grupo}.${c.campo}`, c.atual])));
	const lista = Array.isArray(pedidas) ? pedidas : [];
	if (!lista.length) erros.push('Informe ao menos uma correção.');
	lista.forEach((p, i) => {
		const achado = encontrar(p && p.grupo, p && p.campo);
		if (!achado) { erros.push(`Correção ${i + 1}: escolha o grupo e o campo.`); return; }
		const v = limpo(p.valor);
		const { grupo, campo, nome } = achado;
		if (!v) erros.push(`${nome}: informe o valor correto.`);
		else if (v.length > LIMITES.valor) erros.push(`${nome}: até ${LIMITES.valor} caracteres (tem ${v.length}).`);
		else if (erroDoValor(campo, v)) erros.push(`${nome}: ${erroDoValor(campo, v)}.`);
		else if (v === atuais.get(`${grupo}.${campo}`)) erros.push(`${nome}: o valor informado é o que já está no CT-e.`);
		if (correcoes.some((c) => c.grupo === grupo && c.campo === campo)) erros.push(`${nome}: o campo foi informado mais de uma vez.`);
		correcoes.push({ grupo, campo, nome, valor: v });
	});
	return { correcoes, erros };
}

module.exports = { GRUPOS, LIMITES, limpo, elemento, valor, catalogo, encontrar, lerCarta, conferir };
