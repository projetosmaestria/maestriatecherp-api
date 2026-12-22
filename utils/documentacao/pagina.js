/* Executado na página da documentação (Swagger UI), depois de window.DOC_SAX. Ver index.js. */
(function () {
	var dados = window.DOC_SAX;
	var raiz = document.getElementById('swagger-ui');
	document.documentElement.lang = 'pt-BR';

	function criar(tag, atributos, filhos) {
		var el = document.createElement(tag);
		Object.keys(atributos || {}).forEach(function (k) { el.setAttribute(k, atributos[k]); });
		(filhos || []).forEach(function (f) { el.append(f); });
		return el;
	}

	// Cabeçalho
	var base = dados.atual === 'integracao' ? '../' : './';
	var abas = criar('nav', { class: 'doc-abas', 'aria-label': 'Documentações' }, [
		criar('a', dados.atual === 'integracao' ? { href: './', 'aria-current': 'page' } : { href: base + 'integracao/' }, ['Integrações']),
		criar('a', dados.atual === 'completa' ? { href: './', 'aria-current': 'page' } : { href: base }, ['API completa']),
	]);
	var acoes = criar('div', { class: 'doc-acoes' }, dados.links.map(function (l) {
		var atributos = { href: l.url, class: l.principal ? 'doc-botao doc-principal' : 'doc-botao' };
		if (l.externo) { atributos.target = '_blank'; atributos.rel = 'noopener'; }
		if (l.dica) atributos.title = l.dica;
		return criar('a', atributos, [l.texto]);
	}));
	raiz.before(criar('header', { class: 'doc-topo' }, [
		criar('strong', { class: 'doc-marca' }, ['MaestriaTech ', criar('span', {}, ['API'])]), abas, acoes,
	]));

	// Índice de assuntos (no celular, recolhido)
	function abrirAssunto(nome) {
		if (!window.ui) return;
		window.ui.layoutActions.updateFilter('');
		window.ui.layoutActions.show(['operations-tag', nome], true);
		var tentativas = 0;
		(function rolar() {
			// A lista volta da busca aos poucos: rola só quando todos os assuntos estiverem na tela
			var titulos = document.querySelectorAll('.opblock-tag[data-tag]');
			if (titulos.length < dados.assuntos.length && tentativas++ < 40) return setTimeout(rolar, 50);
			var alvo = [].find.call(titulos, function (h) { return h.dataset.tag === nome; });
			if (alvo) alvo.scrollIntoView({ block: 'start' });
		})();
	}
	var indice = criar('details', { class: 'doc-indice' }, [criar('summary', {}, ['Assuntos'])]);
	var lista = criar('ul');
	dados.assuntos.forEach(function (a) {
		var botao = criar('button', { type: 'button' }, [criar('span', {}, [a.nome]), criar('small', {}, [String(a.quantidade)])]);
		botao.addEventListener('click', function () {
			if (!larga.matches) indice.open = false;
			abrirAssunto(a.nome);
		});
		lista.append(criar('li', {}, [botao]));
	});
	indice.append(lista);
	var larga = window.matchMedia('(min-width: 1000px)');
	function ajustar() { indice.open = larga.matches; }
	larga.addEventListener('change', ajustar);
	ajustar();
	var corpo = criar('div', { class: 'doc-corpo' });
	raiz.before(corpo);
	corpo.append(indice, raiz);

	// Textos do Swagger UI em português (ele não tem tradução própria)
	var TEXTOS = {
		'Authorize': 'Informar acesso', 'Available authorizations': 'Informar acesso', 'Logout': 'Remover', 'Close': 'Fechar',
		'Name:': 'Nome:', 'In:': 'Em:', 'Value:': 'Valor:', 'Username:': 'Usuário:', 'Password:': 'Senha:',
		'Try it out': 'Testar', 'Cancel': 'Cancelar', 'Execute': 'Enviar', 'Clear': 'Limpar', 'Reset': 'Restaurar',
		'Parameters': 'Parâmetros', 'No parameters': 'Sem parâmetros', 'Responses': 'Respostas', 'Response body': 'Corpo da resposta',
		'Response headers': 'Cabeçalhos da resposta', 'Server response': 'Resposta do servidor', 'Request URL': 'Endereço chamado',
		'Name': 'Nome', 'Description': 'Descrição', 'Code': 'Código', 'Details': 'Detalhes', 'Example Value': 'Exemplo', 'Model': 'Modelo',
		'Response content type': 'Tipo da resposta', 'Parameter content type': 'Tipo do corpo', 'Download': 'Baixar',
		'No operations defined in spec!': 'Nenhum endpoint encontrado.',
		'OK': 'Sucesso', 'Created': 'Criado', 'Bad Request': 'Requisição inválida', 'Unauthorized': 'Sem acesso válido', 'Forbidden': 'Sem permissão',
		'Not Found': 'Não encontrado', 'Conflict': 'Registro em uso ou em conflito', 'Unprocessable Entity': 'Campos inválidos',
		'Too Many Requests': 'Limite de chamadas atingido', 'Internal Server Error': 'Erro interno', 'Service Unavailable': 'Serviço indisponível',
	};
	// Dados de quem usa (resposta, exemplo, campos) nunca são traduzidos
	var NAO_TRADUZIR = 'pre, code, textarea, input, select, .parameter__name, .opblock-summary-path, .doc-indice, .info';
	function traduzir(no) {
		if (no.nodeType === 3) {
			var atual = no.nodeValue.trim();
			var novo = TEXTOS[atual];
			if (novo && no.parentElement && !no.parentElement.closest(NAO_TRADUZIR)) no.nodeValue = no.nodeValue.replace(atual, novo);
			return;
		}
		if (no.nodeType !== 1) return;
		if (no.matches('.operation-filter-input')) campoBusca(no);
		no.childNodes.forEach(traduzir);
	}
	function campoBusca(campo) {
		campo.placeholder = 'Buscar por endereço, assunto ou descrição (ex.: cliente resumo)';
		campo.setAttribute('aria-label', 'Buscar endpoints');
	}
	new MutationObserver(function (mudancas) {
		mudancas.forEach(function (m) {
			if (m.type === 'characterData') traduzir(m.target);
			else m.addedNodes.forEach(traduzir);
		});
	}).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
