const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação das características (CadCaracteristica.SpeedButton3Click e Caracteristicas.SpeedButton1Click do desktop).
 * Diferenças de propósito:
 *   - não grava duas características com a mesma descrição e unidade;
 *   - não troca o tipo para numérico se há valores em texto nos produtos ou padronizados (quebraria o cálculo de peso
 *     e volume);
 *   - o código da nova vem do INSERT (o desktop relia "a última com esta descrição e unidade");
 *   - a exclusão confere o uso: o desktop só barrava as do cálculo de peso/volume. Com valor em produtos o MySQL recusava
 *     (chave estrangeira) e, nos padronizados e orçamentos, os valores ficavam órfãos ou sumiam sem aviso.
 */

async function repetida(t, colunas, codigo) {
	const [r] = await b.consultar(`SELECT CODIGO AS codigo FROM ${cat.PUB()}.caracteristicas WHERE DESCRICAO = :d AND UNIDADE = :u AND CODIGO <> :c LIMIT 1`,
		{ d: colunas.DESCRICAO, u: colunas.UNIDADE, c: Number(codigo) || 0 }, t);
	return r ? Number(r.codigo) : 0;
}

/** Grava (nova sem `codigo`). Devolve { antes, depois } no formato da tela (para o log). */
async function gravar(codigo, dados) {
	const colunas = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravada = codigo ? await consulta.bruta(codigo, t, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Característica ${codigo} não encontrada.`);
		const outra = await repetida(t, colunas, codigo);
		if (outra) throw regras.erro(409, `Já existe a característica ${outra} - ${colunas.DESCRICAO} (${colunas.UNIDADE}).`, { repetida: outra });
		if (gravada && colunas.TIPO === 'NUMERO' && (gravada.TIPO || 'NUMERO') !== 'NUMERO') {
			const u = await consulta.uso(codigo, t);
			const qtd = u.texto_produtos + u.texto_padronizados;
			if (qtd) {
				throw regras.erro(409, `Não é possível trocar o tipo para numérico: ${qtd} valor(es) gravado(s) em produtos ou padronizados não são números`
					+ ' (ex.: "95%", "2 atuadores"). Corrija esses valores antes ou mantenha o tipo texto.', { texto: qtd });
			}
		}
		const antes = gravada ? consulta.basico(gravada) : null;
		let id = Number(codigo) || 0;
		if (gravada) {
			await b.executar(`UPDATE ${cat.PUB()}.caracteristicas SET DESCRICAO = :DESCRICAO, DESCRICAO_REDUZIDA = :DESCRICAO_REDUZIDA, UNIDADE = :UNIDADE,
				TIPO = :TIPO, SINCRONIZADO = 0 WHERE CODIGO = :id`, { ...colunas, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${cat.PUB()}.caracteristicas (DESCRICAO, DESCRICAO_REDUZIDA, UNIDADE, TIPO)
				VALUES (:DESCRICAO, :DESCRICAO_REDUZIDA, :UNIDADE, :TIPO)`, colunas, t));
		}
		return { antes, depois: consulta.basico(await consulta.bruta(id, t)) };
	});
}

/** Motivos que impedem excluir (vazio: pode). */
function impedimentos(l, u) {
	const m = [];
	if (l.UTILIZADA_CALCULO_PESO === 'S' || l.UTILIZADA_CALCULO_VOLUME === 'S') m.push('entra no cálculo de peso/volume dos parâmetros do sistema');
	if (u.produtos) m.push(`tem valor em ${u.produtos} produto(s)`);
	if (u.padronizados) m.push(`tem valor em ${u.padronizados} padronizado(s)`);
	if (u.orcamentos) m.push(`foi usada em ${u.orcamentos} orçamento(s)/pedido(s)`);
	return m;
}

/** Exclui (tudo ou nada). Devolve as excluídas (para o log). */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma característica.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const codigo of lista) {
			const l = await consulta.bruta(codigo, t, { travar: true });
			if (!l) throw regras.erro(404, `Característica ${codigo} não encontrada.`);
			const m = impedimentos(l, await consulta.uso(codigo, t));
			if (m.length) problemas.push(`${l.CODIGO} - ${l.DESCRICAO}: ${m.join('; ')}.`);
			alvos.push(consulta.basico(l));
		}
		if (problemas.length) {
			throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir a característica ${problemas[0]}` : 'Nenhuma característica foi excluída: algumas estão em uso.', problemas);
		}
		for (const c of alvos) await b.executar(`DELETE FROM ${cat.PUB()}.caracteristicas WHERE CODIGO = :c`, { c: c.codigo }, t);
		return alvos;
	});
}

module.exports = { gravar, excluir, impedimentos };
