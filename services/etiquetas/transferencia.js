/*
 * Exportar e importar a configuração dos modelos de etiqueta entre bases de clientes (arquivo .json), sem banco.
 * Contrato: docs/etiquetas/02_fase1_api.md, seção 3.1.
 *
 * Arquivo (envelope versionado):
 *   { formato: 'saxweb-etiqueta', versao: 1, aplicacao: 'SAX Web', exportado_em: '2026-11-11T14:30:00-03:00', quantidade,
 *     modelos: [ { nome, descricao, origem, unidade, gabarito, midia, layout, ajuste_x_mm, ajuste_y_mm, volumes_produto } ] }
 *
 * Só vai o que descreve a etiqueta: nada do que é da base do cliente (código, empresa, padrão, situação, usuários,
 * datas, modelo de origem, sistema, vínculo com tipos_etiq). As imagens "arquivo" já ficam no layout como data URI
 * (PNG/JPG, até ~300 KB cada) e vão junto; "logo_empresa" usa a logo da empresa da base onde for impressa.
 *
 * Importação: cada modelo passa pela mesma validação do cadastro (layout.validarModelo), com variável desconhecida como
 * aviso; vira um modelo NOVO, ativo, sem ser padrão, para todas as empresas; nome repetido na origem ganha
 * " (importado)", " (importado 2)"...
 */
const layoutSvc = require('./layout');
const variaveis = require('./variaveis');
const gabaritos = require('./gabaritos');

const FORMATO = 'saxweb-etiqueta';
const VERSAO = 1;
const MAX_MODELOS = 50;
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB (cabe ~5 imagens de 300 KB; um modelo sem imagem tem poucos KB)
const MAX_NOME = 100;

/** Data e hora locais com o fuso (ex.: 2026-11-11T14:30:00-03:00). */
function dataHoraLocal(d = new Date()) {
	const p = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
	const fuso = -d.getTimezoneOffset();
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${fuso >= 0 ? '+' : '-'}${p(fuso / 60)}:${p(fuso % 60)}`;
}

/** Modelo da API (modelos.paraApi, com layout) → item do arquivo, sem os campos da base do cliente. */
function paraArquivo(m) {
	return {
		nome: m.nome,
		descricao: m.descricao || '',
		origem: m.origem,
		unidade: m.unidade,
		gabarito: m.gabarito || null,
		midia: m.midia,
		layout: m.layout,
		ajuste_x_mm: Number(m.ajuste_x) || 0,
		ajuste_y_mm: Number(m.ajuste_y) || 0,
		volumes_produto: m.volumes_produto === 'S' ? 'S' : 'N',
	};
}

/** Envelope do arquivo com os modelos (lista de modelos da API, com layout). */
function envelope(lista, agora = new Date()) {
	const itens = lista.map(paraArquivo);
	return { formato: FORMATO, versao: VERSAO, aplicacao: 'MaestriaTech', exportado_em: dataHoraLocal(agora), quantidade: itens.length, modelos: itens };
}

/** Nome do arquivo sugerido: etiqueta-<nome>.json (um modelo) ou etiquetas-<n>-modelos-<data>.json. */
function nomeArquivo(lista, agora = new Date()) {
	const slug = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'modelo';
	if (lista.length === 1) return `etiqueta-${slug(lista[0].nome)}.json`;
	const p = (n) => String(n).padStart(2, '0');
	return `etiquetas-${lista.length}-modelos-${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}.json`;
}

/** Nome comparável como no banco (utf8mb4_unicode_ci: sem diferenciar maiúsculas nem acentos, espaços no fim). */
const normalizarNome = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Nome livre na origem: o próprio ou com " (importado)", " (importado 2)"... (cabendo nos 100 caracteres). */
function nomeLivre(nome, nomesUsados) {
	const usados = new Set([...nomesUsados].map(normalizarNome));
	if (!usados.has(normalizarNome(nome))) return nome;
	for (let n = 1; n < 1000; n++) {
		const sufixo = n === 1 ? ' (importado)' : ` (importado ${n})`;
		const candidato = `${nome.slice(0, MAX_NOME - sufixo.length).trim()}${sufixo}`;
		if (!usados.has(normalizarNome(candidato))) return candidato;
	}
	return null;
}

/**
 * Confere o envelope: { problemas } (vazio = ok). `bytes` = tamanho do arquivo (o compacto, quando não informado).
 */
function conferirEnvelope(arq, bytes) {
	const tamanho = Number(bytes) > 0 ? Number(bytes) : Buffer.byteLength(JSON.stringify(arq ?? null) || '', 'utf8');
	if (tamanho > MAX_BYTES) return [`Arquivo grande demais: ${(tamanho / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB (até 2 MB por arquivo). Exporte menos modelos por vez`];
	if (!arq || typeof arq !== 'object' || Array.isArray(arq) || arq.formato !== FORMATO) {
		return ['O arquivo não é uma configuração de etiquetas exportada pelo MaestriaTech (use "Exportar configuração" na tela de origem)'];
	}
	const versao = Number(arq.versao);
	if (!Number.isInteger(versao) || versao < 1) return ['Versão do arquivo inválida'];
	if (versao > VERSAO) return [`O arquivo foi gerado por uma versão mais nova do MaestriaTech (formato ${versao}; esta instalação lê até o ${VERSAO}). Atualize esta instalação para importar`];
	if (!Array.isArray(arq.modelos) || !arq.modelos.length) return ['O arquivo não tem modelos de etiqueta'];
	if (arq.modelos.length > MAX_MODELOS) return [`No máximo ${MAX_MODELOS} modelos por arquivo (este tem ${arq.modelos.length}). Exporte em partes`];
	return [];
}

const mm = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/**
 * Analisa cada modelo do arquivo (já com o envelope conferido). `nomesUsados` = { [origem]: Set(nomes normalizados) }
 * dos modelos que já existem nesta base. Devolve a lista na ordem do arquivo:
 *   { indice, nome_original, nome, renomeado, origem, origem_rotulo, unidade, unidade_rotulo, tamanho, gabarito_nome,
 *     elementos, imagens, avisos, problemas, situacao: 'criar' | 'recusado', dados (para modelos.incluir) }
 */
function analisar(arq, nomesUsados = {}) {
	const usados = {};
	const usadosDa = (origem) => {
		if (!usados[origem]) usados[origem] = new Set(nomesUsados[origem] ? [...nomesUsados[origem]].map(normalizarNome) : []);
		return usados[origem];
	};
	return arq.modelos.map((bruto, i) => {
		const item = { indice: i + 1, nome_original: '', nome: '', renomeado: false, origem: '', origem_rotulo: '', unidade: '', unidade_rotulo: '', tamanho: '', gabarito_nome: '', elementos: 0, imagens: 0, avisos: [], problemas: [], situacao: 'recusado' };
		if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
			item.problemas.push('Item do arquivo não é um modelo de etiqueta');
			return item;
		}
		item.nome_original = String(bruto.nome ?? '').trim();
		let gabarito = bruto.gabarito ? String(bruto.gabarito) : null;
		const temMidia = bruto.midia && typeof bruto.midia === 'object';
		if (gabarito && !gabaritos.PORCHAVE[gabarito]) {
			// Gabarito de uma versão mais nova: as medidas da mídia vão no arquivo e valem sozinhas
			if (temMidia) { item.avisos.push(`O gabarito "${gabarito}" não existe nesta versão: o modelo fica com as medidas do arquivo (mídia personalizada)`); gabarito = null; }
		}
		const corpo = {
			nome: item.nome_original, descricao: bruto.descricao, origem: bruto.origem, unidade: bruto.unidade, gabarito,
			...(temMidia ? { midia: bruto.midia } : {}), layout: bruto.layout,
			ajuste_x: bruto.ajuste_x_mm, ajuste_y: bruto.ajuste_y_mm, volumes_produto: bruto.volumes_produto,
			filial: null, padrao: 'N', ativo: 'S',
		};
		const { dados, problemas, avisos } = layoutSvc.validarModelo(corpo, null, { desconhecidas: 'aviso' });
		item.problemas.push(...problemas);
		item.avisos.push(...avisos);
		item.origem = dados.origem;
		item.origem_rotulo = (variaveis.ORIGENS[dados.origem] || {}).rotulo || dados.origem;
		item.unidade = dados.unidade;
		item.unidade_rotulo = variaveis.UNIDADES[dados.unidade] || dados.unidade;
		if (dados.midia && dados.midia.etiqueta) {
			const g = dados.gabarito ? gabaritos.PORCHAVE[dados.gabarito] : null;
			item.tamanho = `${mm(dados.midia.etiqueta.largura)} × ${mm(dados.midia.etiqueta.altura)} mm`;
			item.gabarito_nome = g ? g.nome : `Personalizado (${dados.midia.tipo === 'rolo' ? 'rolo' : 'folha'})`;
		}
		const elementos = (dados.layout && dados.layout.elementos) || [];
		item.elementos = elementos.length;
		item.imagens = elementos.filter((e) => e.tipo === 'imagem' && e.origem === 'arquivo').length;
		if (elementos.some((e) => e.tipo === 'imagem' && e.origem === 'logo_empresa')) {
			item.avisos.push('Usa a logo da empresa: sai a logo cadastrada nesta base (a de cada empresa dos documentos)');
		}
		const restritas = new Set();
		elementos.forEach((e) => layoutSvc.chavesDoElemento(e).forEach((c) => { const def = variaveis.variavel(dados.origem, c); if (def && def.permissao) restritas.add(`{${c}}`); }));
		if (restritas.size) item.avisos.push(`Usa variáveis de custo (${[...restritas].join(', ')}): saem em branco para quem não tem a permissão de visualizar custos (009.11)`);

		if (!item.problemas.length) {
			const nome = nomeLivre(dados.nome, usadosDa(dados.origem));
			if (!nome) item.problemas.push('Não há nome livre para este modelo (renomeie no arquivo)');
			else {
				item.renomeado = nome !== dados.nome;
				if (item.renomeado) item.avisos.unshift(`Já existe um modelo "${dados.nome}" nas etiquetas de ${item.origem_rotulo.toLowerCase()}: entra como "${nome}"`);
				dados.nome = nome;
				usadosDa(dados.origem).add(normalizarNome(nome));
			}
		}
		item.nome = dados.nome || item.nome_original;
		if (!item.problemas.length) { item.situacao = 'criar'; item.dados = dados; }
		return item;
	});
}

/** Item da análise sem os dados internos (resposta da API). */
const publico = ({ dados, ...resto }) => resto;

module.exports = { FORMATO, VERSAO, MAX_MODELOS, MAX_BYTES, paraArquivo, envelope, nomeArquivo, nomeLivre, normalizarNome, conferirEnvelope, analisar, publico, dataHoraLocal };
