const dbPrincipal = require('../../databases/sq_principal');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const ajusteEmpenho = require('./ajuste_empenho');

/*
 * PPCP > Ordens de produção > Mais ações > Separar estoque (424.05): reserva os lotes/séries dos componentes que
 * controlam lote para uma ordem aberta. Porte de PCP/u_separacaoestoqueppcp.pas do SAX desktop, com as decisões de
 * 22/12/2026 (docs/ppcp_op/separacao_estoque.md):
 *   - o setor é o de cada componente no empenho, e o usuário precisa ter acesso a ele;
 *   - a separação pode ser parcial, mas não passa do previsto, salvo com "Separar acima da quantidade vendida" (SEPAR_SUPERIOR);
 *   - a reserva é real no SAX Web: o lote separado não fica disponível para outras ordens nem para a separação de pedidos;
 *   - sem saldo disponível a gravação é recusada; nada muda no estoque (quem baixa é o encerramento, que usa esses lotes).
 * A gravação é da rotina única de estoque (services/estoque/movimento.js::reservarLotesProducao). A auditoria fica com o
 * controller, depois do commit.
 */

const PRI = () => bancoEmpresa.banco('principal');
const numero = (v) => Number(v) || 0;
const arred = (v) => Math.round(numero(v) * 1e7) / 1e7;
const { ErroAjuste } = ajusteEmpenho;
const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const controlaLote = (c) => String(c.lote_serie || '').toUpperCase() === 'S';
const soma = (lotes) => arred((lotes || []).reduce((s, l) => s + numero(l.quantidade), 0));
const nomeComponente = (c) => `${numero(c.produto)} - ${c.descricao || ''}`.trim();
const textoLotes = (lotes) => (lotes || []).map((l) => `${[l.lote, l.serie].filter(Boolean).join('/') || l.lote_serie} (${arred(l.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 7 })})`).join(', ');

/** Parâmetro do sistema "Separar acima da quantidade vendida" (parametros.SEPAR_SUPERIOR), como no desktop. */
async function separarAcima(t) {
	const [p] = await q(`SELECT SEPAR_SUPERIOR s FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return String((p && p.s) || 'N').trim().toUpperCase() === 'S';
}

function conferirAberta(op, id) {
	if (!op) throw new ErroAjuste(404, `Ordem de produção ${id} não encontrada.`);
	if (op.SITUACAO === 'E') throw new ErroAjuste(409, `A ordem de produção ${id} está encerrada: só dá para separar estoque de uma ordem aberta.`);
}

/** Componentes com lote da ordem, o que já está separado e o que a tela precisa (GET /ordens_producao/:id/separacao). */
async function ler(req, id) {
	const op = await ajusteEmpenho.lerOp(id);
	conferirAberta(op, id);
	const [todos, separados, meus, acima, decimais, nomes] = await Promise.all([
		ajusteEmpenho.lerComponentes(id), ajusteEmpenho.lotesSeparados(id), ajusteEmpenho.setoresDoUsuario(req), separarAcima(), ajusteEmpenho.decimaisDaEmpresa(op.FILIAL),
		q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0`),
	]);
	const liberados = new Set(meus.map((s) => numero(s.codigo)));
	const componentes = todos.filter(controlaLote).map((c) => {
		const lotes = separados.get(String(numero(c.item))) || [];
		return {
			item: numero(c.item), produto: numero(c.produto), descricao: c.descricao || '', unidade: c.sigla_base || c.unidade || '', previsto: arred(c.previsto),
			setor: numero(c.setor), setor_nome: (nomes.find((s) => numero(s.codigo) === numero(c.setor)) || {}).nome || '', setor_liberado: liberados.has(numero(c.setor)),
			separado: soma(lotes), lotes: lotes.map(({ lote_serie, ...l }) => ({ lote_serie_id: lote_serie, ...l })),
		};
	});
	return { codigo: id, componentes, sem_lote: todos.length - componentes.length, separar_acima: acima, decimais };
}

/**
 * Regras da separação de um componente (pura): devolve a lista de problemas.
 * `anterior` = separação gravada; `liberados` = setores do usuário; a mesma separação já gravada não é conferida de novo.
 */
function conferirComponente(c, lotes, { liberados, acima, decimais }) {
	const nome = nomeComponente(c);
	if (!controlaLote(c)) return [`${nome} não controla lote/série: não há o que separar.`];
	if (!numero(c.setor)) return [`${nome} está sem setor: informe o setor no ajuste de empenho antes de separar.`];
	if (!liberados.has(numero(c.setor))) return [`Você não tem acesso ao setor ${numero(c.setor)}, de onde sai o componente ${nome}.`];
	const problemas = [];
	if (lotes.some((l) => ajusteEmpenho.casasDecimais(numero(l.quantidade)) > decimais)) problemas.push(`${nome}: a quantidade aceita até ${decimais} casa(s) decimal(is) nesta empresa.`);
	const total = soma(lotes);
	if (!acima && total > arred(c.previsto) + 0.0000001) {
		problemas.push(`${nome}: a separação (${total.toLocaleString('pt-BR')}) passa do previsto (${arred(c.previsto).toLocaleString('pt-BR')}). Para separar a mais, o parâmetro "Separar acima da quantidade vendida" precisa estar em "Sim" (Parâmetros > Parâmetros do sistema).`);
	}
	return problemas;
}

const assinatura = (lotes) => (lotes || []).map((l) => `${numero(l.lote_serie ?? l.lote_serie_id)}:${arred(l.quantidade)}`).sort().join('|');

/**
 * Grava a separação (PUT /ordens_producao/:id/separacao { componentes: [{ item, produto, lotes: [{ lote_serie_id,
 * quantidade }] }] }): troca a dos componentes enviados (lista vazia retira) e mantém a dos demais. Tudo ou nada.
 * Com limpar, retira a separação da ordem inteira. Devolve { alterados: [{ antes, depois, descricao }], avisos }.
 */
async function gravar(req, id, corpo = {}, { limpar = false } = {}) {
	const enviados = Array.isArray(corpo.componentes) ? corpo.componentes : [];
	if (!limpar && !enviados.length) throw new ErroAjuste(422, 'Informe os componentes da separação.', { erros: ['componentes'] });
	return dbPrincipal.transaction(async (t) => {
		conferirAberta(await ajusteEmpenho.lerOp(id, t, true), id);
		const op = await ajusteEmpenho.lerOp(id, t);
		const componentes = await ajusteEmpenho.lerComponentes(id, t, true);
		const antes = await ajusteEmpenho.lotesSeparados(id, t);
		const regras = {
			liberados: new Set((await ajusteEmpenho.setoresDoUsuario(req, t)).map((s) => numero(s.codigo))),
			acima: await separarAcima(t), decimais: await ajusteEmpenho.decimaisDaEmpresa(op.FILIAL, t),
		};
		const novos = new Map();
		const problemas = [];
		if (limpar) {
			if (!antes.size) throw new ErroAjuste(409, `A ordem de produção ${id} não tem estoque separado.`);
			componentes.filter((c) => antes.has(String(numero(c.item)))).forEach((c) => {
				if (numero(c.setor) && !regras.liberados.has(numero(c.setor))) problemas.push(`Você não tem acesso ao setor ${numero(c.setor)}, de onde sai o componente ${nomeComponente(c)}.`);
			});
		}
		for (const e of enviados) {
			const c = componentes.find((x) => numero(x.item) === numero(e.item) && numero(x.produto) === numero(e.produto));
			if (!c) { problemas.push(`O componente ${numero(e.produto)} (item ${numero(e.item)}) não pertence à ordem.`); continue; }
			const chave = String(numero(c.item));
			if (novos.has(chave)) { problemas.push(`${nomeComponente(c)} aparece mais de uma vez.`); continue; }
			const lotes = (Array.isArray(e.lotes) ? e.lotes : []).map((l) => ({ lote_serie: numero(l.lote_serie_id ?? l.lote_serie), quantidade: arred(l.quantidade) }));
			if (lotes.some((l) => !l.lote_serie)) { problemas.push(`${nomeComponente(c)}: escolha os lotes/séries da lista.`); continue; }
			if (assinatura(lotes) === assinatura(antes.get(chave))) continue;
			problemas.push(...conferirComponente(c, lotes, regras));
			novos.set(chave, lotes);
		}
		if (problemas.length) throw new ErroAjuste(422, problemas.join(' '), { erros: problemas });
		if (!limpar && !novos.size) return { alterados: [], avisos: [] };

		const estoque = require('../estoque/movimento');
		let avisos = [];
		if (limpar) await estoque.apagarReservaLotesOrca({ producao: id }, { transaction: t, req });
		else {
			const itens = componentes.filter(controlaLote).map((c) => {
				const chave = String(numero(c.item));
				return { item: numero(c.item), produto: numero(c.produto), setor: numero(c.setor), lotes: novos.has(chave) ? novos.get(chave) : (antes.get(chave) || []).map((l) => ({ lote_serie: l.lote_serie, quantidade: l.quantidade })) };
			});
			({ avisos } = await estoque.reservarLotesProducao({ producao: id, itens }, { transaction: t, req }));
		}
		const depois = await ajusteEmpenho.lotesSeparados(id, t);
		const alterados = [];
		for (const c of componentes) {
			const chave = String(numero(c.item));
			if (assinatura(antes.get(chave)) === assinatura(depois.get(chave))) continue;
			alterados.push({ item: numero(c.item), componente: nomeComponente(c), antes: textoLotes(antes.get(chave)), depois: textoLotes(depois.get(chave)) });
		}
		return { alterados, avisos };
	});
}

module.exports = { ler, gravar, conferirComponente };
