const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Listas da transação gravadas junto com ela (Cadastros > Transações, controllers/geral/transacoes.js):
 *
 *   CFOP relacional (relacao_cfop_transacao): na importação do XML de uma NF-e/CT-e recebida, o SAX desktop troca o
 *   CFOP do documento pela regra de CFOP da transação ligada a ele (FuncoesVendas.pas, ConsultaCFOPReferenciado).
 *     CFOP_ORIGEM  = código da regra (publico.regras_cfop.CODIGO), uma das CFOP01–CFOP08 da transação
 *     CFOP_DESTINO = os 3 últimos dígitos do CFOP do documento (5102 e 6102 → 102), como o desktop grava
 *   Grupos de serviço aceitos (transacoes_grupos_servico): lista de cad_sgru (vazia = todos), só com SERVICOS = S.
 *
 * Como o desktop (VENDAS/CADTRANSACOES.pas, salvarCFOPSRelacionados e a gravação dos grupos), a gravação apaga e
 * insere as listas por FILIAL + código da transação. Diferenças aprovadas no SAX Web: a lista é conferida (422) — a
 * regra precisa ser uma das oito da transação, o final de CFOP precisa existir nas regras de CFOP, um final aponta
 * para uma regra só e não há repetidos —, os grupos precisam existir e não se repetem, e o ITEM é renumerado 1..n.
 * O desktop aceita repetidos e relações sem regra (CFOP_ORIGEM 0): a leitura daqui usa DISTINCT e mostra as sem regra
 * à parte. Campo ausente no corpo = a lista fica como está; no tipo Complemento (L) o CFOP relacional não muda (o
 * desktop desabilita os botões); com "Aceita serviços" = N a lista de grupos é limpa (o desktop só grava com S).
 */

const PUB = () => bancoEmpresa.banco('publico');
const MAX_ITENS = 300;
const NUMEROS_REGRA = [1, 2, 3, 4, 5, 6, 7, 8];
const PRIMEIRO_DIGITO = { E: '1', S: '5' };

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** Os 3 últimos dígitos do CFOP digitado ("5102", "5.102", "6102" ou "102" → "102"); null se não for CFOP. */
function sufixoDe(valor) {
	const d = String(valor === null || valor === undefined ? '' : valor).replace(/\D/g, '');
	if (/^[1-7]\d{3}$/.test(d)) return d.slice(1);
	if (/^\d{1,3}$/.test(d) && String(valor).trim().replace(/\D/g, '') === String(valor).trim()) return d.padStart(3, '0');
	return null;
}

const sufixo3 = (v) => String(Number(v) || 0).padStart(3, '0');

/** Códigos das regras de CFOP preenchidas na transação (CFOP01–CFOP08), na ordem, sem repetir. */
function regrasDaTransacao(registro) {
	const lista = [];
	NUMEROS_REGRA.forEach((n) => {
		const v = Number(registro && registro[`CFOP0${n}`]) || 0;
		if (v > 0 && !lista.includes(v)) lista.push(v);
	});
	return lista;
}

/** Relações gravadas (sem repetidos), na ordem da regra e do CFOP. */
async function lerRelacoes(filial, codigo, transaction) {
	const linhas = await consultar(
		`SELECT DISTINCT CFOP_ORIGEM regra, CFOP_DESTINO cfop FROM relacao_cfop_transacao
		  WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo ORDER BY CFOP_ORIGEM, CFOP_DESTINO`,
		{ filial: Number(filial) || 0, codigo: Number(codigo) || 0 }, transaction
	);
	return linhas.map((l) => ({ regra: Number(l.regra) || 0, cfop: sufixo3(l.cfop) }));
}

/** Grupos de serviço aceitos (sem repetidos), na ordem do item, com o nome. */
async function lerGrupos(filial, codigo, transaction) {
	const linhas = await consultar(
		`SELECT g.GRUPO_SERVICO codigo, MIN(g.ITEM) item, MAX(TRIM(s.NOME)) nome FROM transacoes_grupos_servico g
		   LEFT JOIN ${PUB()}.cad_sgru s ON s.CODIGO = g.GRUPO_SERVICO
		  WHERE g.FILIAL = :filial AND g.TRANSACAO = :codigo AND g.GRUPO_SERVICO > 0
		  GROUP BY g.GRUPO_SERVICO ORDER BY item, codigo`,
		{ filial: Number(filial) || 0, codigo: Number(codigo) || 0 }, transaction
	);
	return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || `Grupo ${l.codigo} (não encontrado)` }));
}

/** { sufixo: descrição } pela regra de CFOP de menor código com aquele final (como o desktop mostra). */
async function descricoesSufixos(sufixos, transaction) {
	const lista = [...new Set(sufixos.map(sufixo3))];
	if (!lista.length) return {};
	const linhas = await consultar(
		`SELECT TRIM(CFOP) sufixo, DESCRICAO descricao FROM ${PUB()}.regras_cfop WHERE CFOP IN (:lista) ORDER BY CODIGO`,
		{ lista }, transaction
	);
	const mapa = {};
	linhas.forEach((l) => { if (!(l.sufixo in mapa)) mapa[l.sufixo] = l.descricao; });
	return mapa;
}

/** { código: { codigo, cfop, ent_sai, descricao } } das regras informadas. */
async function regrasInfo(codigos, transaction) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return {};
	const linhas = await consultar(
		`SELECT CODIGO codigo, TRIM(CFOP) cfop, ENT_SAI ent_sai, DESCRICAO descricao FROM ${PUB()}.regras_cfop WHERE CODIGO IN (:lista)`,
		{ lista }, transaction
	);
	return Object.fromEntries(linhas.map((l) => [Number(l.codigo), { codigo: Number(l.codigo), cfop: l.cfop, ent_sai: l.ent_sai, descricao: l.descricao }]));
}

/** Rótulo da regra no histórico e nos avisos: "Regra 539 (1.102)". */
const rotuloRegra = (codigo, info) => (info ? `Regra ${codigo} (${PRIMEIRO_DIGITO[info.ent_sai] || 'x'}.${info.cfop})` : `Regra ${codigo}`);

/** Finais de CFOP que apontam para mais de uma regra: [{ cfop, regras: [..] }] (só entre as relações com regra). */
function conflitos(relacoes) {
	const porCfop = new Map();
	relacoes.filter((r) => r.regra > 0).forEach((r) => {
		if (!porCfop.has(r.cfop)) porCfop.set(r.cfop, []);
		if (!porCfop.get(r.cfop).includes(r.regra)) porCfop.get(r.cfop).push(r.regra);
	});
	return [...porCfop.entries()].filter(([, regras]) => regras.length > 1).map(([cfop, regras]) => ({ cfop, regras }));
}

/*
 * Dados para a tela (GET /transacoes/:id): as relações com a descrição do final de CFOP, os conflitos (um final em
 * mais de uma regra) e os grupos. Relações cuja regra não está entre as oito da transação (CFOP_ORIGEM 0 ou regra
 * retirada pelo desktop) vêm com sem_regra = true.
 */
async function detalhar(linha, transaction) {
	const relacoes = await lerRelacoes(linha.FILIAL, linha.CODIGO, transaction);
	const grupos = await lerGrupos(linha.FILIAL, linha.CODIGO, transaction);
	const descricoes = await descricoesSufixos(relacoes.map((r) => r.cfop), transaction);
	const daTransacao = regrasDaTransacao(linha);
	return {
		relacoes_cfop: relacoes.map((r) => ({ ...r, descricao: descricoes[r.cfop] || '', sem_regra: !daTransacao.includes(r.regra) })),
		conflitos_cfop: conflitos(relacoes.filter((r) => daTransacao.includes(r.regra))),
		grupos_servico: grupos,
	};
}

/*
 * Confere as listas do corpo contra o registro já montado (regras aplicadas) e devolve
 * { relacoes, grupos, problemas }: relacoes/grupos = null quando a lista não deve mudar.
 *   corpo.relacoes_cfop: [{ regra, cfop }]  (cfop com 4 dígitos, com ou sem ponto, ou os 3 finais)
 *   corpo.grupos_servico: [código]
 */
async function preparar(registro, corpo = {}, transaction) {
	const problemas = [];
	let relacoes = null;
	let grupos = null;

	// CFOP relacional
	if (corpo.relacoes_cfop !== undefined && registro.TIPO !== 'L') {
		if (!Array.isArray(corpo.relacoes_cfop)) problemas.push('CFOP relacional: lista inválida');
		else if (corpo.relacoes_cfop.length > MAX_ITENS) problemas.push(`CFOP relacional: até ${MAX_ITENS} CFOPs`);
		else {
			const daTransacao = regrasDaTransacao(registro);
			const info = await regrasInfo(daTransacao, transaction);
			relacoes = [];
			const vistos = new Set();
			for (const item of corpo.relacoes_cfop) {
				const regra = Number(item && item.regra) || 0;
				const bruto = item ? item.cfop : '';
				const cfop = sufixoDe(bruto);
				if (!cfop) { problemas.push(`CFOP relacional: "${String(bruto ?? '').slice(0, 10)}" não é um CFOP válido (informe os 4 dígitos, ex.: 5102)`); continue; }
				if (!daTransacao.includes(regra)) {
					problemas.push(regra > 0
						? `CFOP relacional: a regra ${regra} (CFOP x.${cfop}) não é uma das regras de CFOP desta transação`
						: `CFOP relacional: o CFOP x.${cfop} está sem regra; escolha uma das regras de CFOP da transação ou remova-o`);
					continue;
				}
				const chave = `${regra}:${cfop}`;
				if (vistos.has(chave)) { problemas.push(`CFOP relacional: o CFOP x.${cfop} está repetido na ${rotuloRegra(regra, info[regra]).toLowerCase()}`); continue; }
				vistos.add(chave);
				relacoes.push({ regra, cfop });
			}
			for (const c of conflitos(relacoes)) {
				problemas.push(`CFOP relacional: o CFOP x.${c.cfop} está em mais de uma regra (${c.regras.map((r) => rotuloRegra(r, info[r])).join(' e ')}); deixe em uma só`);
			}
			const sufixos = [...new Set(relacoes.map((r) => r.cfop))];
			if (sufixos.length) {
				const existentes = await descricoesSufixos(sufixos, transaction);
				sufixos.filter((s) => !(s in existentes)).forEach((s) => problemas.push(`CFOP relacional: não há regra de CFOP terminada em ${s} (x.${s})`));
			}
		}
	}

	// Grupos de serviço: só com "Aceita serviços"
	if (registro.SERVICOS !== 'S') grupos = [];
	else if (corpo.grupos_servico !== undefined) {
		if (!Array.isArray(corpo.grupos_servico)) problemas.push('Grupos de serviço: lista inválida');
		else if (corpo.grupos_servico.length > MAX_ITENS) problemas.push(`Grupos de serviço: até ${MAX_ITENS} grupos`);
		else {
			grupos = [];
			for (const bruto of corpo.grupos_servico) {
				const codigo = Number(bruto && typeof bruto === 'object' ? bruto.codigo : bruto);
				if (!Number.isInteger(codigo) || codigo <= 0) { problemas.push(`Grupos de serviço: código inválido (${String(bruto).slice(0, 10)})`); continue; }
				if (grupos.includes(codigo)) { problemas.push(`Grupos de serviço: o grupo ${codigo} está repetido`); continue; }
				grupos.push(codigo);
			}
			if (grupos.length) {
				const achados = (await consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_sgru WHERE CODIGO IN (:lista)`, { lista: grupos }, transaction)).map((l) => Number(l.codigo));
				grupos.filter((g) => !achados.includes(g)).forEach((g) => problemas.push(`Grupo de serviço ${g} não encontrado`));
			}
		}
	}
	return { relacoes, grupos, problemas };
}

/** Grava as listas preparadas (null = não mexe), apagando e inserindo por FILIAL + código, na transação recebida. */
async function gravar(filial, codigo, { relacoes = null, grupos = null } = {}, transaction) {
	const chave = { filial: Number(filial), codigo: Number(codigo) };
	if (relacoes) {
		await principal.query('DELETE FROM relacao_cfop_transacao WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo', { replacements: chave, transaction });
		if (relacoes.length) {
			const repl = { ...chave };
			const valores = relacoes.map((r, i) => { repl[`o${i}`] = r.regra; repl[`d${i}`] = Number(r.cfop); return `(:filial, :codigo, :o${i}, :d${i})`; });
			await principal.query(`INSERT INTO relacao_cfop_transacao (FILIAL, CODIGO_TRANSACAO, CFOP_ORIGEM, CFOP_DESTINO) VALUES ${valores.join(', ')}`, { replacements: repl, transaction });
		}
	}
	if (grupos) {
		await principal.query('DELETE FROM transacoes_grupos_servico WHERE FILIAL = :filial AND TRANSACAO = :codigo', { replacements: chave, transaction });
		if (grupos.length) {
			const repl = { ...chave };
			const valores = grupos.map((g, i) => { repl[`g${i}`] = g; return `(:filial, :codigo, ${i + 1}, :g${i})`; });
			await principal.query(`INSERT INTO transacoes_grupos_servico (FILIAL, TRANSACAO, ITEM, GRUPO_SERVICO) VALUES ${valores.join(', ')}`, { replacements: repl, transaction });
		}
	}
}

/*
 * Textos do histórico (no mesmo registro de auditoria da transação):
 *   relacoes_cfop: "Regra 539 (1.102): 101, 102, 403; Sem regra: 202"
 *   grupos_servico: "Instalação, Manutenção"
 */
async function paraLog(filial, codigo, transaction) {
	const relacoes = await lerRelacoes(filial, codigo, transaction);
	const grupos = await lerGrupos(filial, codigo, transaction);
	const info = await regrasInfo(relacoes.map((r) => r.regra), transaction);
	const porRegra = new Map();
	relacoes.forEach((r) => {
		const rotulo = r.regra > 0 ? rotuloRegra(r.regra, info[r.regra]) : 'Sem regra';
		if (!porRegra.has(rotulo)) porRegra.set(rotulo, []);
		porRegra.get(rotulo).push(r.cfop);
	});
	return {
		relacoes_cfop: [...porRegra.entries()].map(([rotulo, cfops]) => `${rotulo}: ${cfops.join(', ')}`).join('; '),
		grupos_servico: grupos.map((g) => g.nome).join(', '),
	};
}

const ROTULOS = { relacoes_cfop: 'CFOP relacional', grupos_servico: 'Grupos de serviço' };

module.exports = { sufixoDe, regrasDaTransacao, lerRelacoes, lerGrupos, descricoesSufixos, regrasInfo, conflitos, detalhar, preparar, gravar, paraLog, rotuloRegra, ROTULOS };
