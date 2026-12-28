/*
 * Regras puras dos modelos de e-mail (configuracao_modelo_email): o escape gravado pelo desktop e as tags.
 *
 * Escape: o desktop grava '"' como '¤' e '\' como '¥' no campo CONFIGURACAO e desfaz ao ler (BuscaTroca).
 *
 * Tags: »XX[nnn] (» = caractere 187). [000] troca pela informação inteira; com nnn > 0 a informação ocupa exatamente
 * nnn caracteres (cortada ou completada com espaços à direita), para os modelos em texto alinhado. O desktop errava
 * esse caso e apagava parte do texto depois da tag (TCAD.EncSubst); aqui a largura é respeitada.
 * E1..E8 são da empresa que envia, C1..D0 do cliente e X2 a data de hoje por extenso. As tags G1, G2, G3, N0 e PAR só
 * têm valor em outros documentos do desktop e ficam como estão.
 */

const ESCAPE = [['"', '¤'], ['\\', '¥']];
const escapar = (t) => ESCAPE.reduce((s, [de, para]) => s.split(de).join(para), String(t ?? ''));
const desfazerEscape = (t) => ESCAPE.reduce((s, [de, para]) => s.split(para).join(de), String(t ?? ''));

/*
 * O campo CONFIGURACAO é um blob gravado pelo desktop (Delphi 2007, ANSI) em Windows-1252. Só a faixa 0x80-0x9F
 * difere do latin1; o que não existe em cp1252 vira '?', como no desktop.
 */
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
const DE_CP1252 = new Map([...CP1252].map((c, i) => [c, 0x80 + i]));
const paraCp1252 = (t) => Buffer.from([...String(t ?? '')].map((c) => {
	const n = c.codePointAt(0);
	if (DE_CP1252.has(c)) return DE_CP1252.get(c);
	return n < 0x80 || (n >= 0xA0 && n <= 0xFF) ? n : 0x3F;
}));
const deCp1252 = (buf) => (Buffer.isBuffer(buf) ? [...buf].map((n) => (n >= 0x80 && n <= 0x9F ? CP1252[n - 0x80] : String.fromCharCode(n))).join('') : String(buf ?? ''));

/** Tags oferecidas no editor (as listas "Dados da Empresa" e "Dados do Cliente/Fornecedor" do desktop). */
const TAGS = {
	empresa: { E1: 'Razão social', E2: 'CNPJ', E3: 'Inscrição estadual', E4: 'Endereço', E5: 'Bairro', E6: 'Cidade', E7: 'UF', E8: 'CEP' },
	cliente: { C1: 'Nome / razão social', C2: 'CPF / CNPJ', C3: 'RG / inscrição estadual', C4: 'Endereço', C5: 'Bairro', C6: 'Cidade', C7: 'UF', C8: 'CEP', C9: 'Telefone', D0: 'E-mail' },
	outros: { X2: 'Data de hoje por extenso' },
};

const RE_TAG = /»([A-Z][A-Z0-9])\[(\d{3})\]/g;

/** Tag pronta para inserir (largura 0 = informação inteira). */
const tag = (codigo, largura = 0) => `»${codigo}[${String(Math.max(0, Math.min(999, Number(largura) || 0))).padStart(3, '0')}]`;

const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
const porExtenso = (iso) => { const [a, m, d] = String(iso).split('-'); return `${Number(d)} DE ${MESES[Number(m) - 1]} DE ${a}`; };

/** Valores das tags a partir da empresa, do cliente e da data (AAAA-MM-DD). */
function valores({ empresa = {}, cliente = {}, hoje }) {
	const t = (v) => String(v ?? '').trim();
	const endEmpresa = [t(empresa.endereco), t(empresa.numero) && `, ${t(empresa.numero)}`, t(empresa.complemento) && ` - ${t(empresa.complemento)}`].filter(Boolean).join('');
	return {
		E1: t(empresa.razao_social), E2: t(empresa.cnpj), E3: t(empresa.inscricao), E4: endEmpresa, E5: t(empresa.bairro), E6: t(empresa.cidade), E7: t(empresa.uf), E8: t(empresa.cep),
		C1: t(cliente.nome), C2: t(cliente.cpf), C3: t(cliente.rg), C4: t(cliente.endereco), C5: t(cliente.bairro), C6: t(cliente.cidade), C7: t(cliente.uf), C8: t(cliente.cep),
		C9: t(cliente.telefone), D0: t(cliente.email), X2: hoje ? porExtenso(hoje) : '',
	};
}

/** Troca as tags conhecidas pelos valores (com a largura pedida); as desconhecidas ficam como estão. */
function aplicar(texto, vals) {
	return String(texto ?? '').replace(RE_TAG, (todo, codigo, largura) => {
		if (!Object.prototype.hasOwnProperty.call(vals, codigo)) return todo;
		const v = String(vals[codigo] ?? '');
		const n = Number(largura);
		return n > 0 ? v.slice(0, n).padEnd(n, ' ') : v;
	});
}

/** Tags usadas no texto que não são preenchidas no envio (para avisar no editor). */
function semValor(texto) {
	const conhecidas = new Set(Object.values(TAGS).flatMap((g) => Object.keys(g)));
	return [...new Set([...String(texto ?? '').matchAll(RE_TAG)].map((m) => m[1]).filter((c) => !conhecidas.has(c)))];
}

/** Quantas tags o texto tem (cada ocorrência conta). */
const quantidade = (texto) => [...String(texto ?? '').matchAll(RE_TAG)].length;

/** Valores de exemplo para a prévia (como o Visualizar do desktop). */
const EXEMPLO = {
	empresa: { razao_social: 'RAZÃO SOCIAL DA EMPRESA', cnpj: '00.000.000/0000-00', inscricao: '000.000.000.000', endereco: 'RUA DA EMPRESA', numero: '100', bairro: 'BAIRRO', cidade: 'CIDADE', uf: 'UF', cep: '00000-000' },
	cliente: { nome: 'RAZÃO SOCIAL DO CLIENTE', cpf: '000.000.000-00', rg: '00.000.000-0', endereco: 'RUA DO CLIENTE', bairro: 'BAIRRO', cidade: 'CIDADE', uf: 'UF', cep: '00000-000', telefone: '(00) 0000-0000', email: 'cliente@exemplo.com.br' },
};

module.exports = { escapar, desfazerEscape, paraCp1252, deCp1252, TAGS, tag, valores, aplicar, semValor, quantidade, porExtenso, EXEMPLO, RE_TAG };
