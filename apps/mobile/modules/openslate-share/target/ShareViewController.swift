import UIKit

/// The sheet after a tap on OpenSlate in the share sheet of another app. It saves at once and says in one sentence how it
/// goes on. It cannot open the app: iOS has no way for a Share extension to do that (docs/specs/share-extension.md,
/// section 4).
final class ShareViewController: UIViewController {
  private let spinner = UIActivityIndicatorView(style: .large)
  private let symbol = UIImageView()
  private let words = UILabel()
  private let button = UIButton(type: .system)
  private var work: Task<Void, Never>?
  private var problem: Error?

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    words.font = .preferredFont(forTextStyle: .title3)
    words.adjustsFontForContentSizeCategory = true
    words.textAlignment = .center
    words.numberOfLines = 0
    symbol.preferredSymbolConfiguration = UIImage.SymbolConfiguration(textStyle: .largeTitle)
    symbol.contentMode = .scaleAspectFit
    button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
    button.titleLabel?.adjustsFontForContentSizeCategory = true
    button.addTarget(self, action: #selector(close), for: .touchUpInside)

    let stack = UIStackView(arrangedSubviews: [symbol, spinner, words, button])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 20
    stack.translatesAutoresizingMaskIntoConstraints = false
    // Large text can need more room than the sheet has.
    let scroll = UIScrollView()
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(stack)
    view.addSubview(scroll)
    let middle = stack.centerYAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerYAnchor)
    middle.priority = .defaultLow
    NSLayoutConstraint.activate([
      scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
      scroll.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      stack.topAnchor.constraint(greaterThanOrEqualTo: scroll.contentLayoutGuide.topAnchor, constant: 24),
      stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
      stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 24),
      stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -24),
      stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48),
      button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      button.widthAnchor.constraint(greaterThanOrEqualToConstant: 120),
      middle,
    ])

    show(symbol: nil, "Saving…", button: "Cancel")
    save()
  }

  private func save() {
    let inputs = (extensionContext?.inputItems ?? []).compactMap { $0 as? NSExtensionItem }
    let providers = inputs.flatMap { $0.attachments ?? [] }
    let texts = inputs.compactMap { $0.attributedContentText?.string }
    work = Task { [weak self] in
      do {
        guard let items = SharedItems.inAppGroup() else { throw ShareInput.Problem.failed }
        try await ShareInput.save(providers, texts: texts, to: items)
        self?.show(symbol: "checkmark.circle", ShareWords.saved, button: "Done")
      } catch is CancellationError {
        // The sheet is gone.
      } catch {
        self?.problem = error
        self?.show(symbol: "exclamationmark.circle", (error as? ShareInput.Problem ?? .failed).words, button: "Close")
      }
    }
  }

  private func show(symbol name: String?, _ text: String, button title: String) {
    symbol.image = name.flatMap { UIImage(systemName: $0) }
    symbol.isHidden = name == nil
    if name == nil { spinner.startAnimating() } else { spinner.stopAnimating() }
    words.text = text
    button.setTitle(title, for: .normal)
    if name != nil { UIAccessibility.post(notification: .screenChanged, argument: words) }
  }

  @objc private func close() {
    work?.cancel()
    if let problem {
      extensionContext?.cancelRequest(withError: problem)
    } else {
      extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
  }
}

enum ShareWords {
  static let saved = "Now open OpenSlate to check and save it."
}
