const modulos = require('./modulos_instalados');

/*
 * Telas dos módulos instalados (saxweb-modulos) com colunas escolhidas pelo usuário e filtro avançado salvo: entram em
 * TELAS de controllers/geral/grid_preferencia.js (tipo 'grid') e de controllers/geral/filtro_salvo.js (tipo 'filtros'),
 * no mesmo formato das telas da API. No <pasta>/api/modulo.js do módulo:
 *
 *   telas: {
 *     grid:    () => ({ exemplo_itens: () => ({ colunas, permitido }) }),
 *     filtros: () => ({ exemplo_itens: () => ({ nome: 'Itens (Exemplo)', campos, permitido }) }),
 *   }
 *
 * O nome de cada tela começa pelo nome do módulo e "_" (ex.: exemplo_itens), para não colidir com as telas da API nem
 * com as de outro módulo; tela fora dessa regra fica de fora (com o aviso no log). Sem módulos, devolve {}.
 * A licença do módulo continua sendo conferida nas rotas dele (a listagem e o catálogo do filtro).
 */

/** { tela: () => definição } das telas do tipo ('grid' | 'filtros') de todos os módulos instalados. */
function telas(tipo) {
	const lista = {};
	for (const m of modulos.listar()) {
		const fonte = m.telas && m.telas[tipo];
		if (!fonte) continue;
		let mapa;
		try {
			mapa = typeof fonte === 'function' ? fonte() : fonte;
		} catch (erro) {
			console.error(`[Módulos] Telas (${tipo}) de ${m.nome} ignoradas:`, erro && erro.message ? erro.message : erro);
			continue;
		}
		for (const [nome, definicao] of Object.entries(mapa || {})) {
			if (!nome.startsWith(`${m.nome}_`) || typeof definicao !== 'function') {
				console.error(`[Módulos] Tela "${nome}" de ${m.nome} ignorada: o nome deve começar por "${m.nome}_" e a definição ser uma função.`);
				continue;
			}
			lista[nome] = definicao;
		}
	}
	return lista;
}

module.exports = { telas };
