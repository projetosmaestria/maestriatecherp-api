/*
 * Banco em memória para os testes dos documentos fiscais recebidos (substitui services/fiscal/dfe/banco.js com
 * jest.mock): entende só os comandos que distribuicao.js e manifestacao.js fazem (INSERT, UPDATE por ID e os SELECTs
 * por chave). Não é um banco: serve para conferir o que a rotina grava.
 */
function criar() {
	const tabelas = {};
	const seq = {};
	const t = (nome) => { tabelas[nome] = tabelas[nome] || []; return tabelas[nome]; };
	const nomeTabela = (sql) => (sql.match(/(?:INTO|UPDATE|FROM)\s+[`\w]+\.([`\w]+)/i) || [])[1].replace(/`/g, '');
	const partes = (texto) => {
		const r = []; let nivel = 0; let atual = ''; let aspas = false;
		for (const c of texto) {
			if (c === "'") aspas = !aspas;
			if (!aspas && c === '(') nivel += 1;
			if (!aspas && c === ')') nivel -= 1;
			if (!aspas && nivel === 0 && c === ',') { r.push(atual.trim()); atual = ''; } else atual += c;
		}
		if (atual.trim()) r.push(atual.trim());
		return r;
	};
	const valor = (tok, repl, linha = {}) => {
		const t2 = tok.trim();
		let m;
		if ((m = t2.match(/^:(\w+)$/))) return repl[m[1]] === undefined ? null : repl[m[1]];
		if ((m = t2.match(/^'(.*)'$/s))) return m[1];
		if (/^-?\d+(\.\d+)?$/.test(t2)) return Number(t2);
		if (/^NOW\(\)$/i.test(t2)) return new Date();
		if ((m = t2.match(/^GREATEST\((\w+),\s*(:\w+)\)$/i))) { const a = Number(linha[m[1]] || 0); const b = Number(valor(m[2], repl) || 0); return String(Math.max(a, b)); }
		if ((m = t2.match(/^IFNULL\((\w+),\s*(:\w+)\)$/i))) return linha[m[1]] !== null && linha[m[1]] !== undefined ? linha[m[1]] : valor(m[2], repl);
		if ((m = t2.match(/^IFNULL\((:\w+),\s*(\w+)\)$/i))) { const v = valor(m[1], repl); return v !== null && v !== undefined ? v : linha[m[2]]; }
		throw new Error(`banco em memória: expressão não suportada: ${t2}`);
	};
	function inserir(sql, repl) {
		const nome = nomeTabela(sql);
		const cols = sql.match(/\(([^)]*)\)\s*VALUES/i)[1].split(',').map((c) => c.trim().replace(/`/g, ''));
		const inicio = sql.search(/VALUES\s*\(/i);
		let i = sql.indexOf('(', inicio) + 1;
		let nivel = 1;
		let fim = i;
		for (; fim < sql.length && nivel > 0; fim += 1) { if (sql[fim] === '(') nivel += 1; if (sql[fim] === ')') nivel -= 1; }
		const vals = partes(sql.slice(i, fim - 1));
		const linha = Object.fromEntries(cols.map((c, i) => [c, valor(vals[i], repl)]));
		if (nome === 'dfe_documento_xml') {
			const ja = t(nome).find((l) => l.NFE_DESTINADAS_ID === linha.NFE_DESTINADAS_ID && l.TIPO === linha.TIPO);
			if (ja) { Object.assign(ja, linha); return ja.ID; }
		}
		seq[nome] = (seq[nome] || 0) + 1;
		linha.ID = linha.ID || seq[nome];
		if (nome === 'nfe_destinadas') {
			if (t(nome).some((l) => l.EMPRESA === linha.EMPRESA && l.TIPO_NFE === linha.TIPO_NFE && l.CHAVE_NFE === linha.CHAVE_NFE)) throw new Error('Duplicate entry UNQ_NFE_DESTINADAS_EMPRESA_CHAVE');
			linha.SITUACAO_MANIFESTO = linha.SITUACAO_MANIFESTO || 0;
		}
		t(nome).push(linha);
		return linha.ID;
	}
	function atualizar(sql, repl) {
		const nome = nomeTabela(sql);
		const m = sql.match(/SET\s+([\s\S]*?)\s+WHERE\s+([\s\S]*)$/i);
		const id = repl.id !== undefined ? Number(repl.id) : null;
		const alvo = t(nome).filter((l) => l.ID === id);
		if (/:s <> 2 OR SITUACAO_MANIFESTO = 0/.test(m[2]) && Number(repl.s) === 2) {
			alvo.splice(0, alvo.length, ...alvo.filter((l) => Number(l.SITUACAO_MANIFESTO) === 0));
		}
		const sets = partes(m[1]).map((s) => { const i = s.indexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; });
		alvo.forEach((l) => { const antes = { ...l }; sets.forEach(([c, e]) => { l[c] = valor(e, repl, antes); }); });
		return alvo.length;
	}
	function consultar(sql, repl = {}) {
		const nome = nomeTabela(sql);
		if (nome === 'dfe_documento_xml') return t(nome).filter((l) => l.NFE_DESTINADAS_ID === repl.id && l.TIPO === repl.tipo);
		if (nome === 'nfe_destinadas') return t(nome).filter((l) => l.EMPRESA === repl.f && l.TIPO_NFE === repl.tipo && l.CHAVE_NFE === repl.ch);
		if (nome === 'cte_destinadas_documentos') return t(nome).filter((l) => l.CTE_DESTINADA_ID === repl.id);
		if (nome === 'eve_manifesto') return t(nome).filter((l) => l.ID_NFE_DESTINADAS === repl.id && l.EVENTO === repl.ev).slice(0, 1);
		throw new Error(`banco em memória: consulta não suportada: ${sql.slice(0, 80)}`);
	}
	return {
		consultar: jest.fn(async (sql, repl) => consultar(sql, repl)),
		inserir: jest.fn(async (sql, repl) => inserir(sql, repl)),
		executar: jest.fn(async (sql, repl) => (/^\s*UPDATE/i.test(sql) ? atualizar(sql, repl) : (/^\s*INSERT/i.test(sql) ? (inserir(sql, repl), 1) : 0))),
		emTransacao: jest.fn(async (tr, rotina) => rotina(null)),
		escape: (v) => `'${v}'`,
		tabela: (nome) => t(nome),
		limpar: () => { Object.keys(tabelas).forEach((k) => delete tabelas[k]); Object.keys(seq).forEach((k) => delete seq[k]); },
	};
}
module.exports = { criar };
