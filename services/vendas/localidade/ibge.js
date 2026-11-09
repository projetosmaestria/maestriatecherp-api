const regras = require('./regras');

/*
 * Lista oficial de municípios do IBGE (API pública servicodados.ibge.gov.br), guardada em memória por 24 horas. É a
 * mesma consulta que o desktop fazia pelo ACBrIBGE para achar o código do município pelo nome. Sem internet, as
 * funções lançam 503 e a tela segue com o código digitado (conferido só pelo formato).
 */

const URL = 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado';
const VALIDADE_MS = 24 * 60 * 60 * 1000;
const LIMITE_MS = 15000;
let cache = null;

/** [{ ibge, nome, uf }] — `obter` permite trocar a busca nos testes. */
async function lista({ obter = buscarNaInternet } = {}) {
	if (cache && Date.now() - cache.em < VALIDADE_MS) return cache.dados;
	let brutos;
	try {
		brutos = await obter();
	} catch (e) {
		throw regras.erro(503, 'Não foi possível consultar a lista de municípios do IBGE agora. Verifique a conexão do servidor com a internet e tente de novo.');
	}
	const dados = brutos.map((m) => ({ ibge: String(m['municipio-id']), nome: m['municipio-nome'], uf: m['UF-sigla'] })).filter((m) => /^\d{7}$/.test(m.ibge));
	if (dados.length < 5000) throw regras.erro(503, 'A lista do IBGE veio incompleta. Tente de novo em alguns minutos.');
	cache = { em: Date.now(), dados };
	return dados;
}

async function buscarNaInternet() {
	const resposta = await fetch(URL, { signal: AbortSignal.timeout(LIMITE_MS), headers: { Accept: 'application/json' } });
	if (!resposta.ok) throw new Error(`IBGE respondeu ${resposta.status}`);
	return resposta.json();
}

/** Municípios oficiais de uma UF cujo nome contém todas as palavras (sem acento). */
async function buscar(uf, texto, opcoes) {
	const palavras = String(texto || '').split(/\s+/).map(regras.comparavel).filter(Boolean);
	return (await lista(opcoes)).filter((m) => (!uf || m.uf === uf) && palavras.every((p) => regras.comparavel(m.nome).includes(p)))
		.map((m) => ({ ...m, nome: regras.maiusculas(m.nome), capital: regras.CAPITAIS.has(m.ibge) }))
		.sort((x, y) => x.nome.localeCompare(y.nome));
}

const limparCache = () => { cache = null; };

module.exports = { lista, buscar, limparCache };
