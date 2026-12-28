const principal = require('../../../databases/sq_principal');
const auditoria = require('../../../utils/auditoria');
const c = require('./comum');

/*
 * BI > Planejamento estratégico > Metas e indicadores: o que cada empresa configura sobre o modelo do seu perfil.
 *
 *   ler(req, { filial, ano })            todos os indicadores do perfil (inclusive os que a empresa não acompanha),
 *                                        com responsável, metas do ano e pesos de influência;
 *   gravarIndicadores(req, corpo)        quais indicadores a empresa acompanha e quem responde por cada um (pe_indicador);
 *   gravarMetas(req, corpo)              meta de cada indicador por mês (pe_meta); valor null apaga a meta;
 *   gravarPesos(req, corpo)              peso de influência alterado pela empresa (pe_influencia, só as diferenças do
 *                                        padrão do catálogo); peso null, ou igual ao padrão, volta ao padrão.
 *
 * As gravações conferem tudo antes (422 com a lista completa dos problemas), gravam numa transação só, registram a
 * auditoria por indicador (registro "<empresa>:<chave do indicador>") e devolvem a configuração atualizada.
 * A permissão de cada rota é conferida no controller.
 */

const LIMITE_ITENS = 2000;
const LIMITE_VALOR = 1e14; // DECIMAL(18,4)
const LOG = {
	indicadores: { tabela: 'pe_indicador', entidade: 'Indicador do planejamento estratégico' },
	metas: { tabela: 'pe_meta', entidade: 'Meta do indicador' },
	pesos: { tabela: 'pe_influencia', entidade: 'Peso de influência do indicador' },
};

const anoValido = (v) => Number.isInteger(v) && v >= 2000 && v <= 2100;
/** Número vindo do corpo: número finito ou texto só com dígitos, sinal e ponto. Qualquer outra coisa, NaN. */
const lerNumero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	return typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v.trim()) : NaN;
};
// 0 não pode virar vazio no log (a auditoria trata "0" como campo vazio)
const textoNumero = (v) => (v === null || v === undefined ? '' : (Number(v) === 0 ? 'zero' : String(Number(v))));

/** Configuração da empresa no ano, no formato de GET /bi/planejamento/configuracao. */
async function montar(filial, ano, contexto) {
	const { perfil, disponivel, modelo } = contexto || await c.perfilDaEmpresa(filial);
	const resposta = { filial, ano, perfil, perfil_disponivel: disponivel, indicadores: [] };
	if (!disponivel) return resposta;
	const [config, metas, pesos] = await Promise.all([c.lerIndicadores(filial), c.lerMetas(filial, `${ano}-01`, `${ano}-12`), c.lerPesos(filial)]);
	resposta.indicadores = modelo.map((i) => {
		const daEmpresa = config.get(i.chave) || {};
		return {
			chave: i.chave, nome: i.nome, nivel: i.nivel, perspectiva: i.perspectiva, unidade: i.unidade, sentido: i.sentido,
			pendente: typeof i.calculo === 'function' ? null : (i.pendente || null),
			ativo: daEmpresa.ativo === 'N' ? 'N' : 'S',
			responsavel: daEmpresa.responsavel || null,
			metas: metas.get(i.chave) || {},
			influencia: Object.entries(i.influencia || {}).map(([destino, padrao]) => {
				const alterado = pesos.get(`${i.chave}>${destino}`);
				return { destino, peso: alterado === undefined ? padrao : alterado, peso_padrao: padrao };
			}),
		};
	});
	return resposta;
}

async function ler(req, { filial: filialPedida, ano: anoPedido } = {}) {
	const filial = c.lerFilial(filialPedida);
	const ano = anoPedido === undefined || anoPedido === null || anoPedido === '' ? Number(c.hoje().slice(0, 4)) : Number(anoPedido);
	if (!anoValido(ano)) throw new c.ErroValidacao('Ano inválido: informe o ano com quatro dígitos.');
	await c.conferirEmpresa(req, filial);
	return montar(filial, ano);
}

/** Começo comum das gravações: empresa liberada, perfil com modelo e a lista do corpo. */
async function preparar(req, corpo, campo) {
	const dados = corpo && typeof corpo === 'object' ? corpo : {};
	const filial = c.lerFilial(dados.filial);
	await c.conferirEmpresa(req, filial);
	const contexto = await c.perfilDaEmpresa(filial);
	if (!contexto.perfil) throw new c.ErroValidacao('A empresa ainda não tem o tipo de sistema escolhido (Empresas > Parâmetros da empresa > Regras das telas).');
	if (!contexto.disponivel) throw new c.ErroValidacao(`O tipo de sistema da empresa (${contexto.perfil.nome}) ainda não tem modelo de indicadores.`);
	const lista = dados[campo];
	if (!Array.isArray(lista) || !lista.length) throw new c.ErroValidacao(`Informe a lista "${campo}".`);
	if (lista.length > LIMITE_ITENS) throw new c.ErroValidacao(`A lista "${campo}" aceita até ${LIMITE_ITENS} itens por vez.`);
	const ano = dados.ano === undefined || dados.ano === null || dados.ano === '' ? null : Number(dados.ano);
	if (ano !== null && !anoValido(ano)) throw new c.ErroValidacao('Ano inválido: informe o ano com quatro dígitos.');
	return { filial, contexto, lista, ano, doPerfil: new Map(contexto.modelo.map((i) => [i.chave, i])) };
}

const foraDoPerfil = (chave, contexto) => `${chave || '(sem chave)'}: não faz parte dos indicadores do tipo de sistema da empresa (${contexto.perfil.nome})`;
const usuarioDe = (req) => Number(req && req.userId) || null;

/* ------------------------------------------------------------------ indicadores e responsáveis */

async function gravarIndicadores(req, corpo) {
	const { filial, contexto, lista, ano, doPerfil } = await preparar(req, corpo, 'indicadores');
	const atual = await c.lerIndicadores(filial);
	const problemas = [];
	const vistos = new Set();
	const pedidos = [];
	for (const bruto of lista) {
		const item = bruto && typeof bruto === 'object' ? bruto : {};
		const chave = typeof item.chave === 'string' ? item.chave.trim() : '';
		const definicao = doPerfil.get(chave);
		if (!definicao) { problemas.push(foraDoPerfil(chave, contexto)); continue; }
		if (vistos.has(chave)) { problemas.push(`${definicao.nome}: indicador repetido na lista`); continue; }
		vistos.add(chave);
		const antes = atual.get(chave) || { ativo: 'S', responsavel: null };
		let { ativo } = antes;
		if (item.ativo !== undefined) {
			if (item.ativo !== 'S' && item.ativo !== 'N') problemas.push(`${definicao.nome}: "ativo" precisa ser S ou N`);
			else ativo = item.ativo;
		}
		let responsavelId = antes.responsavel ? antes.responsavel.id : null;
		if (item.responsavel_id !== undefined) {
			const vazio = item.responsavel_id === null || item.responsavel_id === '' || item.responsavel_id === 0 || item.responsavel_id === '0';
			const id = vazio ? null : lerNumero(item.responsavel_id);
			if (!vazio && !(Number.isInteger(id) && id > 0)) problemas.push(`${definicao.nome}: responsável inválido`);
			else responsavelId = id;
		}
		pedidos.push({ chave, definicao, antes, ativo, responsavelId });
	}

	// Só o responsável que está sendo trocado é conferido: quem já respondia pelo indicador e foi inativado depois
	// não impede as outras alterações
	const trocados = [...new Set(pedidos.filter((p) => p.responsavelId && p.responsavelId !== (p.antes.responsavel ? p.antes.responsavel.id : null)).map((p) => p.responsavelId))];
	const colaboradores = new Map();
	if (trocados.length) {
		const linhas = await c.consultar(`SELECT CODIGO id, NOME nome, APELIDO apelido, ATIVO ativo FROM ${c.PUB}.cad_vend WHERE CODIGO IN (:ids)`, { ids: trocados });
		for (const l of linhas) colaboradores.set(Number(l.id), { nome: String(l.nome || l.apelido || '').trim(), ativo: String(l.ativo || '').trim().toUpperCase() === 'S' });
	}
	for (const p of pedidos) {
		if (!trocados.includes(p.responsavelId) || p.responsavelId === (p.antes.responsavel ? p.antes.responsavel.id : null)) continue;
		const colaborador = colaboradores.get(p.responsavelId);
		if (!colaborador) problemas.push(`${p.definicao.nome}: o responsável ${p.responsavelId} não existe no cadastro de colaboradores`);
		else if (!colaborador.ativo) problemas.push(`${p.definicao.nome}: o responsável ${colaborador.nome || p.responsavelId} está inativo`);
	}
	if (problemas.length) throw new c.ErroValidacao(problemas);

	const mudancas = pedidos.filter((p) => p.ativo !== p.antes.ativo || p.responsavelId !== (p.antes.responsavel ? p.antes.responsavel.id : null));
	if (mudancas.length) {
		await principal.transaction(async (transaction) => {
			for (const p of mudancas) {
				await c.executar(`
					INSERT INTO ${c.PRI}.pe_indicador (FILIAL, INDICADOR, ATIVO, RESPONSAVEL_ID, ALTERADO_POR, DATA_ALTERACAO)
					VALUES (:filial, :chave, :ativo, :responsavel, :usuario, NOW())
					ON DUPLICATE KEY UPDATE ATIVO = VALUES(ATIVO), RESPONSAVEL_ID = VALUES(RESPONSAVEL_ID), ALTERADO_POR = VALUES(ALTERADO_POR), DATA_ALTERACAO = VALUES(DATA_ALTERACAO)`,
				{ filial, chave: p.chave, ativo: p.ativo, responsavel: p.responsavelId, usuario: usuarioDe(req) }, transaction);
			}
		});
		const nomeDe = (p) => (p.responsavelId ? ((colaboradores.get(p.responsavelId) || {}).nome || (p.antes.responsavel && p.antes.responsavel.id === p.responsavelId ? p.antes.responsavel.nome : `Colaborador ${p.responsavelId}`)) : '');
		await auditoria.registrarLote(req, mudancas.map((p) => ({
			...LOG.indicadores, registroId: `${filial}:${p.chave}`, acao: 'A', descricao: p.definicao.nome,
			antes: { ativo: p.antes.ativo, responsavel: p.antes.responsavel ? p.antes.responsavel.nome : '' },
			depois: { ativo: p.ativo, responsavel: nomeDe(p) },
			rotulos: { ativo: 'Acompanhar o indicador', responsavel: 'Responsável' },
		})));
	}
	return montar(filial, ano || Number(c.hoje().slice(0, 4)), contexto);
}

/* ------------------------------------------------------------------ metas */

async function gravarMetas(req, corpo) {
	const { filial, contexto, lista, ano, doPerfil } = await preparar(req, corpo, 'metas');
	const problemas = [];
	const vistos = new Set();
	const pedidos = [];
	for (const bruto of lista) {
		const item = bruto && typeof bruto === 'object' ? bruto : {};
		const chave = typeof item.chave === 'string' ? item.chave.trim() : '';
		const definicao = doPerfil.get(chave);
		if (!definicao) { problemas.push(foraDoPerfil(chave, contexto)); continue; }
		if (!c.competenciaValida(item.competencia)) { problemas.push(`${definicao.nome}: competência inválida (${item.competencia === undefined ? 'não informada' : item.competencia}); use AAAA-MM`); continue; }
		const marca = `${chave}|${item.competencia}`;
		if (vistos.has(marca)) { problemas.push(`${definicao.nome}: meta de ${c.competenciaBR(item.competencia)} repetida na lista`); continue; }
		vistos.add(marca);
		let valor = null;
		if (item.valor !== null) {
			valor = lerNumero(item.valor);
			if (Number.isNaN(valor)) { problemas.push(`${definicao.nome}: a meta de ${c.competenciaBR(item.competencia)} não é um número`); continue; }
			if (Math.abs(valor) >= LIMITE_VALOR) { problemas.push(`${definicao.nome}: a meta de ${c.competenciaBR(item.competencia)} é grande demais`); continue; }
			valor = c.arredondar(valor, 4);
		}
		pedidos.push({ chave, definicao, competencia: item.competencia, valor });
	}
	if (problemas.length) throw new c.ErroValidacao(problemas);

	const competencias = pedidos.map((p) => p.competencia).sort();
	const atual = await c.lerMetas(filial, competencias[0], competencias[competencias.length - 1]);
	const antesDe = (p) => { const v = (atual.get(p.chave) || {})[p.competencia]; return v === undefined ? null : v; };
	const mudancas = pedidos.filter((p) => { const a = antesDe(p); return (a === null) !== (p.valor === null) || (a !== null && Math.abs(a - p.valor) >= 0.00005); });
	if (mudancas.length) {
		await principal.transaction(async (transaction) => {
			for (const p of mudancas) {
				const chaveDaLinha = { filial, chave: p.chave, competencia: c.primeiroDia(p.competencia) };
				if (p.valor === null) {
					await c.executar(`DELETE FROM ${c.PRI}.pe_meta WHERE FILIAL = :filial AND INDICADOR = :chave AND COMPETENCIA = :competencia`, chaveDaLinha, transaction);
				} else {
					await c.executar(`
						INSERT INTO ${c.PRI}.pe_meta (FILIAL, INDICADOR, COMPETENCIA, VALOR, ALTERADO_POR, DATA_ALTERACAO)
						VALUES (:filial, :chave, :competencia, :valor, :usuario, NOW())
						ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), ALTERADO_POR = VALUES(ALTERADO_POR), DATA_ALTERACAO = VALUES(DATA_ALTERACAO)`,
					{ ...chaveDaLinha, valor: p.valor, usuario: usuarioDe(req) }, transaction);
				}
			}
		});
		// Um registro de auditoria por indicador, com um campo por mês alterado
		const porIndicador = new Map();
		for (const p of mudancas) {
			if (!porIndicador.has(p.chave)) porIndicador.set(p.chave, { definicao: p.definicao, antes: {}, depois: {}, rotulos: {} });
			const g = porIndicador.get(p.chave);
			const campo = `meta_${p.competencia.replace('-', '_')}`;
			g.antes[campo] = textoNumero(antesDe(p));
			g.depois[campo] = textoNumero(p.valor);
			g.rotulos[campo] = `Meta de ${c.competenciaBR(p.competencia)}`;
		}
		await auditoria.registrarLote(req, [...porIndicador].map(([chave, g]) => ({
			...LOG.metas, registroId: `${filial}:${chave}`, acao: 'A', descricao: g.definicao.nome, antes: g.antes, depois: g.depois, rotulos: g.rotulos,
		})));
	}
	return montar(filial, ano || Number(competencias[0].slice(0, 4)), contexto);
}

/* ------------------------------------------------------------------ pesos de influência */

async function gravarPesos(req, corpo) {
	const { filial, contexto, lista, ano, doPerfil } = await preparar(req, corpo, 'pesos');
	const problemas = [];
	const vistos = new Set();
	const pedidos = [];
	for (const bruto of lista) {
		const item = bruto && typeof bruto === 'object' ? bruto : {};
		const origem = typeof item.origem === 'string' ? item.origem.trim() : '';
		const destino = typeof item.destino === 'string' ? item.destino.trim() : '';
		const definicao = doPerfil.get(origem);
		const alvo = doPerfil.get(destino);
		if (!definicao) { problemas.push(foraDoPerfil(origem, contexto)); continue; }
		if (!alvo) { problemas.push(foraDoPerfil(destino, contexto)); continue; }
		const padrao = (definicao.influencia || {})[destino];
		if (padrao === undefined) { problemas.push(`${definicao.nome} > ${alvo.nome}: esta ligação de influência não existe no modelo do tipo de sistema da empresa`); continue; }
		const marca = `${origem}>${destino}`;
		if (vistos.has(marca)) { problemas.push(`${definicao.nome} > ${alvo.nome}: ligação repetida na lista`); continue; }
		vistos.add(marca);
		let peso = null;
		if (item.peso !== null) {
			peso = lerNumero(item.peso);
			if (Number.isNaN(peso) || peso < 0 || peso > 100) { problemas.push(`${definicao.nome} > ${alvo.nome}: o peso precisa ser um número de 0 a 100`); continue; }
			peso = c.arredondar(peso, 2);
			if (peso === padrao) peso = null; // a tabela guarda só o que difere do padrão
		}
		pedidos.push({ origem, destino, definicao, alvo, padrao, peso, marca });
	}
	if (problemas.length) throw new c.ErroValidacao(problemas);

	const atual = await c.lerPesos(filial);
	const antesDe = (p) => (atual.has(p.marca) ? atual.get(p.marca) : null);
	const mudancas = pedidos.filter((p) => antesDe(p) !== p.peso);
	if (mudancas.length) {
		await principal.transaction(async (transaction) => {
			for (const p of mudancas) {
				const chaveDaLinha = { filial, origem: p.origem, destino: p.destino };
				if (p.peso === null) {
					await c.executar(`DELETE FROM ${c.PRI}.pe_influencia WHERE FILIAL = :filial AND INDICADOR_ORIGEM = :origem AND INDICADOR_DESTINO = :destino`, chaveDaLinha, transaction);
				} else {
					await c.executar(`
						INSERT INTO ${c.PRI}.pe_influencia (FILIAL, INDICADOR_ORIGEM, INDICADOR_DESTINO, PESO, ALTERADO_POR, DATA_ALTERACAO)
						VALUES (:filial, :origem, :destino, :peso, :usuario, NOW())
						ON DUPLICATE KEY UPDATE PESO = VALUES(PESO), ALTERADO_POR = VALUES(ALTERADO_POR), DATA_ALTERACAO = VALUES(DATA_ALTERACAO)`,
					{ ...chaveDaLinha, peso: p.peso, usuario: usuarioDe(req) }, transaction);
				}
			}
		});
		// Um registro de auditoria por indicador de origem, com um campo por ligação alterada
		const texto = (peso, padrao) => (peso === null ? `${textoNumero(padrao)} (padrão)` : textoNumero(peso));
		const porOrigem = new Map();
		for (const p of mudancas) {
			if (!porOrigem.has(p.origem)) porOrigem.set(p.origem, { definicao: p.definicao, antes: {}, depois: {}, rotulos: {} });
			const g = porOrigem.get(p.origem);
			const campo = `peso_${p.destino}`;
			g.antes[campo] = texto(antesDe(p), p.padrao);
			g.depois[campo] = texto(p.peso, p.padrao);
			g.rotulos[campo] = `Peso sobre ${p.alvo.nome}`;
		}
		await auditoria.registrarLote(req, [...porOrigem].map(([origem, g]) => ({
			...LOG.pesos, registroId: `${filial}:${origem}`, acao: 'A', descricao: g.definicao.nome, antes: g.antes, depois: g.depois, rotulos: g.rotulos,
		})));
	}
	return montar(filial, ano || Number(c.hoje().slice(0, 4)), contexto);
}

module.exports = { ler, gravarIndicadores, gravarMetas, gravarPesos, montar, lerNumero };
